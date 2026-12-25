//! The limit on the memory of the whole sidecar process, put on by the sidecar itself without root.
//! `data`/`as` are kernel limits (`setrlimit`); `count` counts what the Rust allocator hands out
//! (not the memories and tables Wasmtime maps itself: those are bounded by the engine's totals).

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

pub struct Counting;

static USED: AtomicUsize = AtomicUsize::new(0);
static LIMIT: AtomicUsize = AtomicUsize::new(usize::MAX);

fn reserve(bytes: usize) -> bool {
    let before = USED.fetch_add(bytes, Ordering::Relaxed);
    if before.saturating_add(bytes) > LIMIT.load(Ordering::Relaxed) {
        USED.fetch_sub(bytes, Ordering::Relaxed);
        return false;
    }
    true
}

// SAFETY: every call is passed to `System` unchanged; a refusal returns null, which the contract allows
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        if !reserve(layout.size()) {
            return std::ptr::null_mut();
        }
        unsafe { System.alloc(layout) }
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        if !reserve(layout.size()) {
            return std::ptr::null_mut();
        }
        unsafe { System.alloc_zeroed(layout) }
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        USED.fetch_sub(layout.size(), Ordering::Relaxed);
        unsafe { System.dealloc(pointer, layout) }
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        if new_size > layout.size() && !reserve(new_size - layout.size()) {
            return std::ptr::null_mut();
        }
        if new_size < layout.size() {
            USED.fetch_sub(layout.size() - new_size, Ordering::Relaxed);
        }
        unsafe { System.realloc(pointer, layout, new_size) }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Data,
    AddressSpace,
    Count,
    None,
}

impl Kind {
    pub fn parse(text: &str) -> anyhow::Result<Self> {
        Ok(match text {
            "data" => Kind::Data,
            "as" => Kind::AddressSpace,
            "count" => Kind::Count,
            "none" => Kind::None,
            _ => anyhow::bail!("unknown memory limit kind {text}"),
        })
    }
}

/// Sets the limit. A kernel limit can only be lowered afterwards, never raised again.
pub fn apply(kind: Kind, bytes: usize) -> anyhow::Result<()> {
    let resource = match kind {
        Kind::Data => libc::RLIMIT_DATA,
        Kind::AddressSpace => libc::RLIMIT_AS,
        Kind::Count => {
            LIMIT.store(bytes, Ordering::Relaxed);
            return Ok(());
        }
        Kind::None => return Ok(()),
    };
    let limit = libc::rlimit {
        rlim_cur: bytes as libc::rlim_t,
        rlim_max: bytes as libc::rlim_t,
    };
    // SAFETY: plain system call with a valid pointer to a local value
    if unsafe { libc::setrlimit(resource, &limit) } != 0 {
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
        "countedBytes": USED.load(Ordering::Relaxed),
    })
}
