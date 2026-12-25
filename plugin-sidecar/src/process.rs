//! What the process does to itself before it reads anything of a plugin, and how it notices that
//! its parent is gone.

use std::io::Read;
use std::time::Duration;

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
    // A descriptor that is not open must be an error that is said, not a parent that has gone
    // SAFETY: only asks about the descriptor
    if unsafe { libc::fcntl(fd, libc::F_GETFD) } < 0 {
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
            end_now(0)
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

    #[test]
    fn a_deadline_is_over_from_its_own_instant_on() {
        let now = monotonic_ns();
        assert!(expired(now));
        assert!(expired(0));
        assert!(!expired(now + 60_000_000_000));
    }
}
