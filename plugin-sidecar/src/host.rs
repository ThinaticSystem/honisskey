//! What one instance's store holds, the record of the request it works on, and the plugin host
//! imports: each one is a message to Node. The method names and argument order are those of the
//! server's in-process runtime (`plugin-worker.ts`).

use serde_json::{Value, json};
use wasmtime::ResourceLimiter;
use wasmtime::component::ResourceTable;
use wasmtime_wasi::{WasiCtx, WasiCtxView, WasiView};

use crate::bindings::honi::plugin_host::{
    config, events, http_out, kv, logger, moderation, policies, scored_index, user_settings, users,
};
use crate::link::Link;
use crate::run_clock::RunClock;

/// Limits of one request and of the host objects of one instance; all come from the command line
#[derive(Clone, Copy)]
pub struct RequestLimits {
    pub log_lines: u32,
    /// Longest log message and attributes passed on
    pub log_text_bytes: usize,
    /// Frames sent to Node for one request: host calls, log lines and the result
    pub sent_bytes: u64,
    /// Frames of the answers Node sends back for one request
    pub reply_bytes: u64,
    /// Host objects of the WASI interfaces (pollables, streams, …) one instance may hold
    pub resources: usize,
    /// Largest random block one call may ask for
    pub random_bytes: u64,
}

pub const SENT_LIMIT: &str = "the limit on what one request sends to the host was reached";
pub const REPLY_LIMIT: &str = "the limit on what the host answers to one request was reached";

/// Everything counted of one request. It exists only while that request runs.
pub struct Record {
    pub id: u64,
    pub host_calls: u32,
    pub log_lines: u32,
    pub dropped_logs: u32,
    /// Time the guest has run
    pub clock: RunClock,
    pub sent_bytes: u64,
    pub reply_bytes: u64,
    /// The limit that ends this request. The guest is stopped when it next gets control back.
    pub over: Option<&'static str>,
}

impl Record {
    pub fn new(id: u64, clock: RunClock) -> Self {
        clock.reset();
        Record {
            id,
            host_calls: 0,
            log_lines: 0,
            dropped_logs: 0,
            clock,
            sent_bytes: 0,
            reply_bytes: 0,
            over: None,
        }
    }

    /// Counts a frame about to be sent; `false` (and the request is over) when it may not be sent
    pub fn may_send(&mut self, bytes: usize, limits: &RequestLimits) -> bool {
        let total = self.sent_bytes.saturating_add(bytes as u64);
        if total > limits.sent_bytes {
            self.over = Some(SENT_LIMIT);
            return false;
        }
        self.sent_bytes = total;
        true
    }

    /// Counts an answer; `false` (and the request is over) when the guest may not have it
    pub fn may_receive(&mut self, bytes: usize, limits: &RequestLimits) -> bool {
        self.reply_bytes = self.reply_bytes.saturating_add(bytes as u64);
        if self.reply_bytes > limits.reply_bytes {
            self.over = Some(REPLY_LIMIT);
            return false;
        }
        true
    }
}

pub struct State {
    pub instance: u64,
    /// `None` between requests, and while the instance is being made
    pub request: Option<Record>,
    link: Link,
    pub limits: Limits,
    pub request_limits: RequestLimits,
    wasi: WasiCtx,
    table: ResourceTable,
}

/// The first `max` bytes, cut on a character boundary
pub fn cut(mut text: String, max: usize) -> String {
    if text.len() > max {
        let mut at = max;
        while !text.is_char_boundary(at) {
            at -= 1;
        }
        text.truncate(at);
    }
    text
}

impl State {
    pub fn new(instance: u64, link: Link, limits: Limits, request_limits: RequestLimits) -> Self {
        let mut table = ResourceTable::new();
        table.set_max_capacity(request_limits.resources);
        State {
            instance,
            request: None,
            link,
            limits,
            request_limits,
            // No arguments, environment, preopened directory or network; standard output and error of
            // the guest go nowhere (the host's second fixes throw them away too)
            wasi: WasiCtx::builder()
                .max_random_size(request_limits.random_bytes)
                .build(),
            table,
        }
    }

    /// The one way a host call or a log line learns which request it belongs to. Without a request
    /// there is nobody to act for, so it is refused.
    pub fn current(&mut self) -> Result<&mut Record, String> {
        self.request
            .as_mut()
            .ok_or_else(|| "no request is running: the call is refused".into())
    }

    async fn ask(&mut self, method: &str, args: Value) -> Result<Value, String> {
        let instance = self.instance;
        let limits = self.request_limits;
        let link = self.link.clone();
        let record = self.current()?;
        record.host_calls += 1;
        let pending = link.expect_answer();
        let message = json!({
            "t": "host",
            "call": pending.call,
            "inst": instance,
            "id": record.id,
            "method": method,
            "args": args,
        });
        let frame = link
            .frame(&message)
            .ok_or("the call to the host is too large")?;
        drop(message);
        if !record.may_send(frame.len(), &limits) {
            return Err(SENT_LIMIT.into());
        }
        if !link.push(frame).await {
            return Err("the host link closed".into());
        }
        let (answer, bytes) = pending.answer().await;
        if !self.current()?.may_receive(bytes, &limits) {
            return Err(REPLY_LIMIT.into());
        }
        answer
    }
}

impl WasiView for State {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView {
            ctx: &mut self.wasi,
            table: &mut self.table,
        }
    }
}

/// What one instance may hold: all its linear memories and tables together
pub struct Limits {
    max_bytes: usize,
    used_bytes: usize,
    max_table_elements: usize,
    /// Core instances, memories and tables of one component instance
    counts: (usize, usize, usize),
    pub linear_memory_bytes: usize,
    pub refused_growths: u32,
}

/// Bytes one table element takes in the engine
const TABLE_ELEMENT_BYTES: usize = 8;

impl Limits {
    pub fn new(max_bytes: usize, max_table_elements: usize, counts: (usize, usize, usize)) -> Self {
        Limits {
            max_bytes,
            used_bytes: 0,
            max_table_elements,
            counts,
            linear_memory_bytes: 0,
            refused_growths: 0,
        }
    }

    fn take(&mut self, bytes: usize) -> bool {
        let allowed = self.used_bytes.saturating_add(bytes) <= self.max_bytes;
        if allowed {
            self.used_bytes += bytes;
        } else {
            self.refused_growths += 1;
        }
        allowed
    }
}

impl ResourceLimiter for Limits {
    fn memory_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        if maximum.is_some_and(|maximum| desired > maximum) || !self.take(desired - current) {
            return Ok(false);
        }
        self.linear_memory_bytes += desired - current;
        Ok(true)
    }

    fn table_growing(
        &mut self,
        current: usize,
        desired: usize,
        maximum: Option<usize>,
    ) -> wasmtime::Result<bool> {
        Ok(maximum.is_none_or(|maximum| desired <= maximum)
            && desired <= self.max_table_elements
            && self.take((desired - current).saturating_mul(TABLE_ELEMENT_BYTES)))
    }

    fn instances(&self) -> usize {
        self.counts.0
    }

    fn memories(&self) -> usize {
        self.counts.1
    }

    fn tables(&self) -> usize {
        self.counts.2
    }
}

fn u64_value(value: u64) -> Value {
    json!({ "$u64": value.to_string() })
}

fn text(value: Value) -> Result<String, String> {
    match value {
        Value::String(text) => Ok(text),
        other => Err(format!("the host answered {other} where a string was due")),
    }
}

fn flag(value: Value) -> Result<bool, String> {
    value
        .as_bool()
        .ok_or_else(|| "the host did not answer a bool".into())
}

fn count(value: Value) -> Result<u32, String> {
    value
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| "the host did not answer a u32".into())
}

fn texts(value: Value) -> Result<Vec<String>, String> {
    match value {
        Value::Array(items) => items.into_iter().map(text).collect(),
        _ => Err("the host did not answer a list".into()),
    }
}

impl kv::Host for State {
    async fn get(&mut self, key: String) -> Result<Option<String>, String> {
        match self.ask("kv.get", json!([key])).await? {
            Value::Null => Ok(None),
            value => text(value).map(Some),
        }
    }

    async fn set(
        &mut self,
        key: String,
        value: String,
        ttl_ms: Option<u64>,
        only_if_absent: bool,
    ) -> Result<bool, String> {
        let args = json!([key, value, ttl_ms.map(u64_value), only_if_absent]);
        flag(self.ask("kv.set", args).await?)
    }

    async fn delete(&mut self, keys: Vec<String>) -> Result<u32, String> {
        count(self.ask("kv.delete", json!([keys])).await?)
    }

    async fn expire(&mut self, key: String, ttl_ms: u64) -> Result<bool, String> {
        flag(
            self.ask("kv.expire", json!([key, u64_value(ttl_ms)]))
                .await?,
        )
    }
}

/// A score that can be put on a frame. JSON has no infinity and no "not a number" (they would arrive as
/// `null`), so the guest is told instead and nothing is sent.
fn finite(score: f64) -> Result<f64, String> {
    score
        .is_finite()
        .then_some(score)
        .ok_or_else(|| "the score is not a finite number".into())
}

fn bound(bound: scored_index::Bound) -> Result<Value, String> {
    Ok(match bound {
        scored_index::Bound::Unbounded => json!({ "tag": "unbounded" }),
        scored_index::Bound::Inclusive(val) => json!({ "tag": "inclusive", "val": finite(val)? }),
        scored_index::Bound::Exclusive(val) => json!({ "tag": "exclusive", "val": finite(val)? }),
    })
}

impl scored_index::Host for State {
    async fn add(&mut self, index: String, score: f64, member: String) -> Result<(), String> {
        self.ask("index.add", json!([index, finite(score)?, member]))
            .await
            .map(drop)
    }

    async fn remove(&mut self, index: String, members: Vec<String>) -> Result<u32, String> {
        count(self.ask("index.remove", json!([index, members])).await?)
    }

    async fn count(
        &mut self,
        index: String,
        min: scored_index::Bound,
        max: scored_index::Bound,
    ) -> Result<u32, String> {
        count(
            self.ask("index.count", json!([index, bound(min)?, bound(max)?]))
                .await?,
        )
    }

    async fn range(
        &mut self,
        index: String,
        min: scored_index::Bound,
        max: scored_index::Bound,
        descending: bool,
        offset: u32,
        limit: Option<u32>,
    ) -> Result<Vec<String>, String> {
        let args = json!([index, bound(min)?, bound(max)?, descending, offset, limit]);
        texts(self.ask("index.range", args).await?)
    }

    async fn remove_range(
        &mut self,
        index: String,
        min: scored_index::Bound,
        max: scored_index::Bound,
    ) -> Result<u32, String> {
        count(
            self.ask(
                "index.removeRange",
                json!([index, bound(min)?, bound(max)?]),
            )
            .await?,
        )
    }
}

impl events::Host for State {
    async fn send_to_user(
        &mut self,
        user_id: String,
        event_type: String,
        body: String,
    ) -> Result<(), String> {
        self.ask("events.sendToUser", json!([user_id, event_type, body]))
            .await
            .map(drop)
    }

    async fn publish(
        &mut self,
        channel: String,
        event_type: String,
        body: String,
        subject_user_id: Option<String>,
    ) -> Result<(), String> {
        let args = json!([channel, event_type, body, subject_user_id]);
        self.ask("events.publish", args).await.map(drop)
    }

    async fn publish_to(
        &mut self,
        user_id: String,
        channel: String,
        event_type: String,
        body: String,
        subject_user_id: Option<String>,
    ) -> Result<(), String> {
        let args = json!([user_id, channel, event_type, body, subject_user_id]);
        self.ask("events.publishTo", args).await.map(drop)
    }
}

impl users::Host for State {
    async fn exists(&mut self, user_id: String) -> Result<bool, String> {
        flag(self.ask("users.exists", json!([user_id])).await?)
    }

    async fn visible_to_caller(
        &mut self,
        user_ids: Vec<String>,
        exclude_muted: bool,
    ) -> Result<Vec<String>, String> {
        texts(
            self.ask("users.visibleToCaller", json!([user_ids, exclude_muted]))
                .await?,
        )
    }

    async fn get_lite(&mut self, user_ids: Vec<String>) -> Result<Vec<String>, String> {
        texts(self.ask("users.getLite", json!([user_ids])).await?)
    }
}

impl policies::Host for State {
    async fn get_of_caller(&mut self, name: String) -> Result<String, String> {
        text(self.ask("policies.getOfCaller", json!([name])).await?)
    }
}

impl config::Host for State {
    async fn get(&mut self) -> Result<String, String> {
        text(self.ask("config.get", json!([])).await?)
    }

    async fn is_set(&mut self, path: String) -> Result<bool, String> {
        flag(self.ask("config.isSet", json!([path])).await?)
    }

    async fn is_enabled(&mut self) -> Result<bool, String> {
        flag(self.ask("config.isEnabled", json!([])).await?)
    }
}

impl user_settings::Host for State {
    async fn get(&mut self, user_id: String) -> Result<String, String> {
        text(self.ask("userSettings.get", json!([user_id])).await?)
    }
}

impl moderation::Host for State {
    async fn log(
        &mut self,
        log_type: String,
        target_user_id: Option<String>,
        info: String,
    ) -> Result<(), String> {
        let args = json!([log_type, target_user_id, info]);
        self.ask("moderation.log", args).await.map(drop)
    }
}

impl http_out::Host for State {
    async fn send(
        &mut self,
        method: String,
        url: String,
        headers: Vec<http_out::Header>,
        body: Option<String>,
    ) -> Result<http_out::Response, String> {
        let headers: Vec<Value> = headers
            .into_iter()
            .map(|h| json!({ "name": h.name, "value": h.value }))
            .collect();
        let mut answer = self
            .ask("httpOut.send", json!([method, url, headers, body]))
            .await?;
        let status = answer["status"]
            .as_u64()
            .and_then(|n| u16::try_from(n).ok());
        Ok(http_out::Response {
            status: status.ok_or("the host did not answer a status")?,
            body: text(answer["body"].take())?,
        })
    }
}

impl logger::Host for State {
    async fn write(&mut self, level: logger::Level, message: String, attributes: Option<String>) {
        let limits = self.request_limits;
        let link = self.link.clone();
        // A line written while an instance is made has no request to go with
        let Ok(record) = self.current() else {
            return;
        };
        if record.log_lines >= limits.log_lines {
            record.dropped_logs += 1;
            return;
        }
        record.log_lines += 1;
        let message = json!({
            "t": "log",
            "id": record.id,
            "level": format!("{level:?}").to_lowercase(),
            "message": cut(message, limits.log_text_bytes),
            "attributes": attributes.map(|text| cut(text, limits.log_text_bytes)),
        });
        let Some(frame) = link.frame(&message) else {
            record.dropped_logs += 1;
            return;
        };
        if !record.may_send(frame.len(), &limits) || !link.push(frame).await {
            record.dropped_logs += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits() -> RequestLimits {
        RequestLimits {
            log_lines: 10,
            log_text_bytes: 100,
            sent_bytes: 1_000,
            reply_bytes: 1_000,
            resources: 10,
            random_bytes: 10,
        }
    }

    /// A state whose link ends in a socket the test can look at
    fn state() -> (State, tokio::net::UnixStream) {
        let (ours, theirs) = tokio::net::UnixStream::pair().expect("a socket pair");
        let (_, output) = ours.into_split();
        let state = State::new(
            7,
            Link::start(output, 1 << 16),
            Limits::new(1 << 20, 10, (1, 1, 1)),
            limits(),
        );
        (state, theirs)
    }

    async fn nothing_was_sent(socket: &tokio::net::UnixStream) {
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        let found = socket.try_read(&mut [0; 16]);
        assert!(
            matches!(&found, Err(error) if error.kind() == std::io::ErrorKind::WouldBlock),
            "{found:?}"
        );
    }

    #[tokio::test]
    async fn a_host_call_of_no_request_is_refused_and_sends_nothing() {
        let (mut state, socket) = state();
        let answer = kv::Host::get(&mut state, "key".into()).await;
        assert_eq!(
            answer,
            Err("no request is running: the call is refused".into())
        );
        nothing_was_sent(&socket).await;
    }

    #[tokio::test]
    async fn a_log_line_of_no_request_is_not_sent() {
        let (mut state, socket) = state();
        logger::Host::write(&mut state, logger::Level::Info, "lost".into(), None).await;
        nothing_was_sent(&socket).await;
    }

    #[tokio::test]
    async fn a_log_line_of_a_request_carries_its_number() {
        use tokio::io::AsyncReadExt;
        let (mut state, mut socket) = state();
        state.request = Some(Record::new(42, RunClock::default()));
        logger::Host::write(&mut state, logger::Level::Info, "found".into(), None).await;
        let length = socket.read_u32_le().await.expect("a length");
        let mut body = vec![0; length as usize];
        socket.read_exact(&mut body).await.expect("a body");
        let frame: Value = serde_json::from_slice(&body).expect("JSON");
        assert_eq!(frame["t"], "log");
        assert_eq!(frame["id"], 42);
        let record = state.request.expect("the record");
        assert_eq!(record.sent_bytes, u64::from(length) + 4);
    }

    #[tokio::test]
    async fn a_score_that_is_not_finite_is_not_sent() {
        use scored_index::{Bound, Host};
        let (mut state, socket) = state();
        state.request = Some(Record::new(1, RunClock::default()));
        let refused = "the score is not a finite number";
        // a call that is sent waits for an answer that never comes, so give up instead of hanging
        let calls = async {
            for score in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
                let (low, high) = (Bound::Inclusive(score), Bound::Exclusive(score));
                let added = Host::add(&mut state, "i".into(), score, "m".into()).await;
                assert_eq!(added, Err(refused.into()));
                let counted = Host::count(&mut state, "i".into(), low, Bound::Unbounded).await;
                assert_eq!(counted, Err(refused.into()));
                let found = Host::range(
                    &mut state,
                    "i".into(),
                    Bound::Unbounded,
                    high,
                    false,
                    0,
                    None,
                );
                assert_eq!(found.await, Err(refused.into()));
                let removed = Host::remove_range(&mut state, "i".into(), low, high).await;
                assert_eq!(removed, Err(refused.into()));
            }
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), calls)
            .await
            .expect("no call waits for the host");
        nothing_was_sent(&socket).await;
        let record = state.request.expect("the record");
        assert_eq!((record.sent_bytes, record.host_calls), (0, 0));
    }

    #[test]
    fn what_is_sent_may_reach_the_limit_but_not_pass_it() {
        let mut record = Record::new(1, RunClock::default());
        assert!(record.may_send(1_000, &limits()));
        assert_eq!(record.over, None);
        assert!(!record.may_send(1, &limits()));
        assert_eq!(record.over, Some(SENT_LIMIT));
        assert_eq!(record.sent_bytes, 1_000);
    }

    #[test]
    fn answers_past_the_limit_end_the_request() {
        let mut record = Record::new(1, RunClock::default());
        assert!(record.may_receive(1_000, &limits()));
        assert!(!record.may_receive(1, &limits()));
        assert_eq!(record.over, Some(REPLY_LIMIT));
    }
}
