//! What the sidecar asks of the process it is.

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
    fn a_deadline_is_over_from_its_own_instant_on() {
        let now = monotonic_ns();
        assert!(expired(now));
        assert!(expired(0));
        assert!(!expired(now + 60_000_000_000));
    }
}
