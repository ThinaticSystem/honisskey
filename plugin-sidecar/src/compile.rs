//! `plugin-sidecar compile`: turns one component into machine code and ends. It never runs code of
//! the plugin, and it opens nothing by path: the parent passes what it reads and writes.

use std::io::{Read, Write};
use std::mem::ManuallyDrop;
use std::os::fd::FromRawFd;
use std::os::unix::fs::FileExt;
use std::os::unix::net::UnixStream;
use std::time::{Duration, Instant};

use anyhow::Context;
use serde_json::json;

use crate::arguments::{Flags, passed_file, read_whole};
use crate::{limits, plugin, process};

/// Every one of them must be given
pub const COMPILE_REQUIRED: [&str; 6] = [
    "--fd",
    "--component-fd",
    "--output-fd",
    "--lock-fd",
    "--compile-threads",
    "--load-limit-mib",
];

/// Largest component that is read
const MAX_COMPONENT_BYTES: u64 = 256 << 20;
/// Longest wait for the line about the finished work to be taken
const SAY_WITHIN: Duration = Duration::from_secs(1);

struct Arguments {
    /// Only for watching the parent and for `locked` / `go`: no frames
    fd: i32,
    component_fd: i32,
    output_fd: i32,
    lock_fd: i32,
    threads: u64,
    load_limit: usize,
}

fn arguments(given: impl Iterator<Item = String>) -> anyhow::Result<Arguments> {
    let mut flags = Flags::new(given, &COMPILE_REQUIRED)?;
    let arguments = Arguments {
        fd: flags.descriptor("--fd")?,
        component_fd: flags.descriptor("--component-fd")?,
        output_fd: flags.descriptor("--output-fd")?,
        lock_fd: flags.descriptor("--lock-fd")?,
        threads: flags.number("--compile-threads", 0)?,
        load_limit: flags.number("--load-limit-mib", 20)? as usize,
    };
    flags.finish()?;
    anyhow::ensure!(
        arguments.threads > 0,
        "--compile-threads must be at least 1"
    );
    Ok(arguments)
}

/// Tells the parent that the queue file is held, and waits for its word. So it can look again
/// whether this machine code is still wanted; closing the channel instead ends this process.
fn wait_for_go(fd: i32) -> anyhow::Result<()> {
    // SAFETY: the parent gives the channel to this process; it stays open until the process ends
    let mut channel = ManuallyDrop::new(unsafe { UnixStream::from_raw_fd(fd) });
    channel.set_nonblocking(false)?;
    if let Err(error) = channel.write_all(b"locked\n") {
        process::cannot_write(fd, &error);
    }
    let mut word = [0; 3];
    if channel.read_exact(&mut word).is_err() {
        process::end_now(process::PARENT_CLOSED);
    }
    anyhow::ensure!(&word == b"go\n", "expected `go` on --fd");
    Ok(())
}

pub fn run(given: impl Iterator<Item = String>) -> anyhow::Result<()> {
    let arguments = arguments(given)?;
    // The one line about the finished work is not waited for either
    process::never_block(libc::STDOUT_FILENO);
    // The compiler's thread pool reads this when it is first used
    // SAFETY: no other thread exists yet
    unsafe { std::env::set_var("RAYON_NUM_THREADS", arguments.threads.to_string()) };
    // Taken before anything else opens a descriptor
    let component = passed_file("--component-fd", arguments.component_fd)?;
    let output = passed_file("--output-fd", arguments.output_fd)?;
    let queue = passed_file("--lock-fd", arguments.lock_fd)?;
    process::harden()?;
    limits::apply(arguments.load_limit)?;
    process::confine();
    process::die_with_parent(arguments.fd).context("cannot use --fd")?;
    process::watch_parent(arguments.fd).context("cannot use --fd")?;
    // `flock` on Linux: the kernel releases it when this process ends, however it ends
    queue.lock().context("cannot lock --lock-fd")?;
    wait_for_go(arguments.fd)?;

    let started = Instant::now();
    let code = plugin::compile(&read_whole(&component, MAX_COMPONENT_BYTES)?)?;
    drop(component);
    // Only now: whatever a compile that was killed left in it goes
    output
        .set_len(0)
        .and_then(|()| output.write_all_at(&code.machine_code, 0))
        .context("cannot write to --output-fd")?;
    let line = json!({
        "compileMs": started.elapsed().as_secs_f64() * 1000.0,
        "bytes": code.machine_code.len(),
        "compatibility": code.compatibility,
    });
    process::write_within(
        libc::STDOUT_FILENO,
        format!("{line}\n").as_bytes(),
        SAY_WITHIN,
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(given: &[(&str, &str)]) -> anyhow::Result<Arguments> {
        arguments(
            given
                .iter()
                .flat_map(|(flag, value)| [flag.to_string(), value.to_string()]),
        )
    }

    fn all() -> Vec<(&'static str, &'static str)> {
        COMPILE_REQUIRED
            .into_iter()
            .zip(["3", "4", "5", "6", "2", "1024"])
            .collect()
    }

    #[test]
    fn all_arguments_given_are_taken() {
        let arguments = parse(&all()).expect("arguments");
        assert_eq!((arguments.fd, arguments.lock_fd), (3, 6));
        assert_eq!(arguments.load_limit, 1024 << 20);
    }

    #[test]
    fn each_argument_left_out_is_named() {
        for (i, flag) in COMPILE_REQUIRED.into_iter().enumerate() {
            let mut given = all();
            given.remove(i);
            let error = parse(&given).err().expect(flag).to_string();
            assert_eq!(error, format!("missing required arguments: {flag}"));
        }
    }

    #[test]
    fn no_thread_and_one_descriptor_twice_are_refused() {
        for (flag, value, expected) in [
            (
                "--compile-threads",
                "0",
                "--compile-threads must be at least 1",
            ),
            (
                "--output-fd",
                "4",
                "--output-fd names a descriptor that another argument names",
            ),
        ] {
            let mut given = all();
            for pair in &mut given {
                if pair.0 == flag {
                    pair.1 = value;
                }
            }
            let error = parse(&given).err().expect(flag).to_string();
            assert_eq!(error, expected);
        }
    }
}
