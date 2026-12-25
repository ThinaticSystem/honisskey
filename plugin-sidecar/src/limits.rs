//! The limit on the memory of the whole sidecar process, put on by the sidecar itself without root:
//! `RLIMIT_DATA`, which counts the writable memory of the process, the guests' memories included.

/// Sets the limit. It can only be lowered afterwards, never raised again.
pub fn apply(bytes: usize) -> anyhow::Result<()> {
    let limit = libc::rlimit {
        rlim_cur: bytes as libc::rlim_t,
        rlim_max: bytes as libc::rlim_t,
    };
    // SAFETY: plain system call with a valid pointer to a local value
    if unsafe { libc::setrlimit(libc::RLIMIT_DATA, &limit) } != 0 {
        anyhow::bail!("setrlimit failed: {}", std::io::Error::last_os_error());
    }
    Ok(())
}

/// What the process has now, for choosing the limit (`VmData`, `VmRSS`, `VmPeak` in KiB)
pub fn status() -> serde_json::Value {
    let text = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let field = |name: &str| {
        text.lines()
            .find_map(|line| line.strip_prefix(name)?.strip_prefix(':'))
            .and_then(|rest| rest.split_whitespace().next()?.parse::<u64>().ok())
    };
    serde_json::json!({
        "vmDataKiB": field("VmData"),
        "vmRssKiB": field("VmRSS"),
        "vmHwmKiB": field("VmHWM"),
        "vmPeakKiB": field("VmPeak"),
    })
}
