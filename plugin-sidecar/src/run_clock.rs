//! The clock behind the per-instance limit on running time. Time that the guest spends waiting for the
//! host is not counted: the clock stops when the guest calls out and starts again when it is resumed.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
struct State {
    spent: Duration,
    since: Option<Instant>,
}

#[derive(Clone, Default)]
pub struct RunClock(Arc<Mutex<State>>);

impl RunClock {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Begins the accounting of one request
    pub fn reset(&self) {
        *self.state() = State::default();
    }

    pub fn resume(&self) {
        self.state().since.get_or_insert_with(Instant::now);
    }

    pub fn pause(&self) {
        let mut state = self.state();
        if let Some(since) = state.since.take() {
            state.spent += since.elapsed();
        }
    }

    pub fn spent(&self) -> Duration {
        let state = self.state();
        state.spent + state.since.map(|since| since.elapsed()).unwrap_or_default()
    }
}
