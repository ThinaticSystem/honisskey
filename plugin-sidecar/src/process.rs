//! What the process does to itself before it reads anything of a plugin, how it notices that
//! its parent is gone, and how it says why it ends.

use std::io::Read;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The exit code when the parent closed its end of the channel. Not 0: a `compile` whose channel was
/// closed to cancel it has not succeeded.
pub const PARENT_CLOSED: i32 = 3;

/// Where this process stands among those the kernel ends first when memory runs out
const OOM_SCORE_ADJ: i32 = 900;

/// No memory image of this process is ever written, and it is ended before the server when memory
/// runs out. Every start of the program does this again: `execve` marks a process dumpable anew.
pub fn harden() -> anyhow::Result<()> {
    // The score first: once the process is not dumpable its files in `/proc` belong to root
    raise_oom_score()?;
    let none = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: plain system calls; the pointer is to a local value
    if unsafe { libc::setrlimit(libc::RLIMIT_CORE, &none) } != 0 {
        anyhow::bail!(
            "cannot forbid core files: {}",
            std::io::Error::last_os_error()
        );
    }
    // A limit of 0 does not stop a kernel that pipes core images to a program (core(5))
    if unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) } != 0 {
        anyhow::bail!(
            "cannot forbid core images: {}",
            std::io::Error::last_os_error()
        );
    }
    Ok(())
}

fn raise_oom_score() -> anyhow::Result<()> {
    const PATH: &str = "/proc/self/oom_score_adj";
    let mut now = String::new();
    std::fs::File::open(PATH)?.read_to_string(&mut now)?;
    if now.trim().parse::<i32>()? < OOM_SCORE_ADJ {
        std::fs::write(PATH, OOM_SCORE_ADJ.to_string())
            .map_err(|error| anyhow::anyhow!("cannot write {PATH}: {error}"))?;
    }
    Ok(())
}

/// The one place where the walls of the operating system will be put around this process. It runs
/// after the limits are set, before any machine code is read and before any thread is created, so that
/// what is put on here holds for every thread.
pub fn confine() {
    // NOTE: empty until plugins of other people are accepted (which walls is not decided yet)
}

/// Ends the process at once, whatever its other threads are doing
pub fn end_now(code: i32) -> ! {
    // SAFETY: ends the process; nothing of it has to be kept
    unsafe { libc::_exit(code) }
}

/// Longest wait for a reason to be taken by whoever reads standard error
const SAY_WITHIN: Duration = Duration::from_secs(1);

/// The one way a reason is said, on standard error. It never panics, and nobody reading, a full
/// device or a full pipe loses the reason but holds the caller for `SAY_WITHIN` at most.
pub fn report(reason: &str) {
    write_within(
        libc::STDERR_FILENO,
        format!("{reason}\n").as_bytes(),
        SAY_WITHIN,
    );
}

/// Says why and ends the process with `code`, whether or not the reason could be said
pub fn end(code: i32, reason: &str) -> ! {
    report(reason);
    end_now(code)
}

/// Writes as much of `bytes` as `fd` takes within `within`
pub fn write_within(fd: i32, bytes: &[u8], within: Duration) {
    // One writer at a time, so that nobody makes the descriptor blocking again under another
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _one = ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // SAFETY: only reads and sets the status flags of the descriptor
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    // Not blocking for this write only: the other end of a shared standard error gets its flags back
    if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
        return;
    }
    let until = Instant::now() + within;
    let mut rest = bytes;
    while !rest.is_empty() {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        let mut writable = libc::pollfd {
            fd,
            events: libc::POLLOUT,
            revents: 0,
        };
        // SAFETY: one valid `pollfd`
        if unsafe { libc::poll(&mut writable, 1, left.as_millis() as i32 + 1) } == 0 {
            break;
        }
        // SAFETY: the pointer and the length are those of `rest`
        let written = unsafe { libc::write(fd, rest.as_ptr().cast(), rest.len()) };
        if written > 0 {
            rest = &rest[written as usize..];
        } else if !matches!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::EAGAIN | libc::EINTR)
        ) {
            break;
        }
    }
    // SAFETY: puts back what was read above
    unsafe { libc::fcntl(fd, libc::F_SETFL, flags) };
}

/// Ends the process after a write to the channel failed: with `PARENT_CLOSED` when the parent has
/// closed it, otherwise with the reason.
pub fn cannot_write(fd: i32, error: &std::io::Error) -> ! {
    let mut channel = libc::pollfd {
        fd,
        events: libc::POLLRDHUP,
        revents: 0,
    };
    // NOTE: a parent that closes can fail the write a moment before it shows here as closed
    // SAFETY: one valid `pollfd`
    if unsafe { libc::poll(&mut channel, 1, 100) } > 0 {
        end_now(PARENT_CLOSED);
    }
    end(1, &format!("Error: cannot write to the channel: {error}"))
}

/// Has the kernel kill this process when its parent ends, also where somebody else still holds a copy of
/// the parent's end of the channel. `fd` is the channel: whoever made the pair has to be the parent.
/// Done at every start of the program. NOTE: "parent" means the thread that started the process, so
/// Node has to start it from its main thread.
pub fn die_with_parent(fd: i32) -> std::io::Result<()> {
    let signal = libc::SIGKILL as libc::c_ulong;
    // SAFETY: plain system calls
    if unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, signal) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    // A parent that ended before that line has been replaced already, and nothing will be sent
    let mut made_by = libc::ucred {
        pid: 0,
        uid: 0,
        gid: 0,
    };
    let mut size = size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: the pointers are to local values, and `size` says how large the first one is
    let read = unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&raw mut made_by).cast(),
            &mut size,
        )
    };
    if read != 0 {
        return Err(std::io::Error::last_os_error());
    }
    // SAFETY: no arguments, cannot fail
    if unsafe { libc::getppid() } != made_by.pid {
        return Err(std::io::Error::other("the parent that made --fd is gone"));
    }
    Ok(())
}

/// Ends the process as soon as the other end of `fd` is closed, whatever the other threads do: they
/// may all be computing, or compiling, and not read the channel for a long time.
pub fn watch_parent(fd: i32) -> std::io::Result<()> {
    // A number of its own for the watcher: when this process closes `fd` (as it does while unwinding),
    // the channel stays open here, so that only the other end can end it. It is never closed. A
    // descriptor that is not open is an error that is said here, not a parent that has gone.
    // SAFETY: only makes a second descriptor of the same channel
    let fd = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 3) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    std::thread::Builder::new()
        .name("parent-watch".into())
        .stack_size(64 << 10)
        .spawn(move || {
            let mut watched = libc::pollfd {
                fd,
                // `POLLHUP`, `POLLERR` and `POLLNVAL` are reported without being asked for
                events: libc::POLLRDHUP,
                revents: 0,
            };
            loop {
                // SAFETY: one valid `pollfd`; the descriptor is only asked about, never read
                let found = unsafe { libc::poll(&mut watched, 1, -1) };
                if found > 0 {
                    break;
                }
                if found < 0 && std::io::Error::last_os_error().raw_os_error() != Some(libc::EINTR)
                {
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
            end_now(PARENT_CLOSED)
        })
        .map(drop)
}

/// Nanoseconds of `CLOCK_MONOTONIC`, the clock of Node's `process.hrtime.bigint()`
pub fn monotonic_ns() -> u64 {
    let mut time = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: a valid pointer to a local value; this clock exists on every Linux
    unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut time) };
    time.tv_sec as u64 * 1_000_000_000 + time.tv_nsec as u64
}

/// Whether a permit that ends at `deadline_ns` can no longer start plugin code
pub fn expired(deadline_ns: u64) -> bool {
    monotonic_ns() >= deadline_ns
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_channel_that_is_not_open_is_refused() {
        // A negative number is never an open descriptor, and `poll` would wait on it for ever
        assert!(watch_parent(-1).is_err());
    }

    fn pipe() -> (std::os::fd::OwnedFd, std::os::fd::OwnedFd) {
        use std::os::fd::FromRawFd;
        let mut ends = [0; 2];
        // SAFETY: room for two descriptors, which are then owned here and nowhere else
        unsafe {
            assert_eq!(libc::pipe2(ends.as_mut_ptr(), libc::O_CLOEXEC), 0);
            (
                std::os::fd::OwnedFd::from_raw_fd(ends[0]),
                std::os::fd::OwnedFd::from_raw_fd(ends[1]),
            )
        }
    }

    #[test]
    fn a_reason_nobody_takes_holds_the_caller_only_for_a_while() {
        use std::os::fd::AsRawFd;
        let (_read, write) = pipe();
        let started = Instant::now();
        // far more than a pipe holds, and nobody reads
        write_within(
            write.as_raw_fd(),
            &vec![b'x'; 1 << 20],
            Duration::from_millis(200),
        );
        assert!(started.elapsed() >= Duration::from_millis(200));
        assert!(started.elapsed() < Duration::from_secs(2));
        // SAFETY: only reads the status flags
        let flags = unsafe { libc::fcntl(write.as_raw_fd(), libc::F_GETFL) };
        assert_eq!(flags & libc::O_NONBLOCK, 0);
    }

    #[test]
    fn a_reason_without_a_reader_is_given_up_at_once() {
        use std::os::fd::AsRawFd;
        let (read, write) = pipe();
        drop(read);
        let started = Instant::now();
        write_within(write.as_raw_fd(), b"reason", Duration::from_secs(5));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn a_deadline_is_over_from_its_own_instant_on() {
        let now = monotonic_ns();
        assert!(expired(now));
        assert!(expired(0));
        assert!(!expired(now + 60_000_000_000));
    }
}
