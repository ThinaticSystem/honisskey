//! What the parent passes to `compile` and `serve`: pairs of a flag and its value, and descriptors it
//! has opened. Every flag a use asks for must be given, nothing else may be, and no value has a
//! default. Neither use takes a path.

use std::collections::HashMap;
use std::fs::File;
use std::os::fd::FromRawFd;
use std::os::unix::fs::FileExt;

use anyhow::Context;

pub struct Flags {
    found: HashMap<String, String>,
    descriptors: Vec<i32>,
}

impl Flags {
    pub fn new(mut given: impl Iterator<Item = String>, required: &[&str]) -> anyhow::Result<Self> {
        let mut found = HashMap::new();
        while let Some(flag) = given.next() {
            let value = given
                .next()
                .with_context(|| format!("{flag} needs a value"))?;
            found.insert(flag, value);
        }
        let missing: Vec<&str> = required
            .iter()
            .copied()
            .filter(|flag| !found.contains_key(*flag))
            .collect();
        anyhow::ensure!(
            missing.is_empty(),
            "missing required arguments: {}",
            missing.join(", ")
        );
        Ok(Flags {
            found,
            descriptors: Vec::new(),
        })
    }

    pub fn text(&mut self, flag: &str) -> anyhow::Result<String> {
        self.found
            .remove(flag)
            .with_context(|| format!("{flag} is required"))
    }

    /// `count << shift`, refused rather than wrapped
    pub fn number(&mut self, flag: &str, shift: u32) -> anyhow::Result<u64> {
        let value = self.text(flag)?;
        let count: u64 = value
            .parse()
            .with_context(|| format!("{flag} is not a whole number: {value}"))?;
        count
            .checked_mul(1 << shift)
            .with_context(|| format!("{flag} is too large: {value}"))
    }

    /// The number of a descriptor. No two flags may name the same one.
    pub fn descriptor(&mut self, flag: &str) -> anyhow::Result<i32> {
        let fd = i32::try_from(self.number(flag, 0)?)?;
        anyhow::ensure!(
            !self.descriptors.contains(&fd),
            "{flag} names a descriptor that another argument names"
        );
        self.descriptors.push(fd);
        Ok(fd)
    }

    /// Refuses what was not asked for
    pub fn finish(self) -> anyhow::Result<()> {
        match self.found.keys().next() {
            Some(flag) => Err(anyhow::anyhow!("unknown flag {flag}")),
            None => Ok(()),
        }
    }
}

/// The file behind a descriptor the parent passed for `flag`. It is closed when this is dropped, so
/// it has to be taken before anything else opens a descriptor.
pub fn passed_file(flag: &str, fd: i32) -> anyhow::Result<File> {
    // SAFETY: only asks about the descriptor
    anyhow::ensure!(
        unsafe { libc::fcntl(fd, libc::F_GETFD) } >= 0,
        "cannot use {flag}: {}",
        std::io::Error::last_os_error()
    );
    // SAFETY: open, and the parent gives it to this process alone; no other argument names it
    let file = unsafe { File::from_raw_fd(fd) };
    anyhow::ensure!(file.metadata()?.is_file(), "{flag} is not a file");
    Ok(file)
}

/// All of a file from its first byte, wherever its offset stands
pub fn read_whole(file: &File, largest: u64) -> anyhow::Result<Vec<u8>> {
    let length = file.metadata()?.len();
    anyhow::ensure!(length <= largest, "a file of {length} bytes is too large");
    // Asked for, not assumed: under the memory limit of the process this is an error with a reason
    let mut bytes = Vec::new();
    bytes.try_reserve_exact(length as usize)?;
    bytes.resize(length as usize, 0);
    file.read_exact_at(&mut bytes, 0)?;
    Ok(bytes)
}
