//! What one instance's store holds, and the plugin host imports: each one is a message to Node.
//! The method names and argument order are those jco gives the same fake host in the Node runtimes.

use serde_json::{Value, json};
use wasmtime::component::ResourceTable;
use wasmtime::ResourceLimiter;
use wasmtime_wasi::{WasiCtx, WasiCtxView, WasiView};

use crate::bindings::honi::plugin_host::{
    config, events, http_out, kv, logger, moderation, policies, scored_index, user_settings, users,
};
use crate::link::Link;
use crate::run_clock::RunClock;

/// The request an instance is working on, so that Node can tell who the caller is
#[derive(Clone, Copy)]
pub struct Request {
    pub id: u64,
    /// True while a fresh instance runs `init` (Node answers those calls as the system)
    pub init: bool,
}

pub struct State {
    pub instance: u64,
    pub request: Request,
    pub host_calls: u32,
    pub link: Link,
    pub clock: RunClock,
    pub limits: Limits,
    pub local_kv: bool,
    /// Log lines of the current request, and how many were thrown away
    pub logged: u32,
    pub dropped_logs: u32,
    wasi: WasiCtx,
    table: ResourceTable,
}

/// Longest log message and attributes passed on, and the most lines of one request
const LOG_TEXT_BYTES: usize = 8 << 10;
const LOG_LINES: u32 = 100;
/// Host objects of the WASI interfaces (pollables, streams, …) one instance may hold
const MAX_RESOURCES: usize = 10_000;
/// Largest random block one call may ask for
const MAX_RANDOM_BYTES: u64 = 1 << 20;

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
    pub fn new(
        instance: u64,
        link: Link,
        clock: RunClock,
        limits: Limits,
        local_kv: bool,
    ) -> Self {
        let mut table = ResourceTable::new();
        table.set_max_capacity(MAX_RESOURCES);
        State {
            instance,
            request: Request { id: 0, init: false },
            host_calls: 0,
            link,
            clock,
            limits,
            local_kv,
            logged: 0,
            dropped_logs: 0,
            // No arguments, environment, preopened directory or network; standard output and error of
            // the guest go nowhere (the host's second fixes throw them away too)
            wasi: WasiCtx::builder().max_random_size(MAX_RANDOM_BYTES).build(),
            table,
        }
    }

    async fn ask(&mut self, method: &str, args: Value) -> Result<Value, String> {
        self.host_calls += 1;
        self.link
            .host_call(json!({
                "inst": self.instance,
                "id": self.request.id,
                "init": self.request.init,
                "method": method,
                "args": args,
            }))
            .await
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
        if self.local_kv {
            self.host_calls += 1;
            return Ok(None);
        }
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

fn bound(bound: scored_index::Bound) -> Value {
    match bound {
        scored_index::Bound::Unbounded => json!({ "tag": "unbounded" }),
        scored_index::Bound::Inclusive(val) => json!({ "tag": "inclusive", "val": val }),
        scored_index::Bound::Exclusive(val) => json!({ "tag": "exclusive", "val": val }),
    }
}

impl scored_index::Host for State {
    async fn add(&mut self, index: String, score: f64, member: String) -> Result<(), String> {
        self.ask("index.add", json!([index, score, member]))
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
            self.ask("index.count", json!([index, bound(min), bound(max)]))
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
        let args = json!([index, bound(min), bound(max), descending, offset, limit]);
        texts(self.ask("index.range", args).await?)
    }

    async fn remove_range(
        &mut self,
        index: String,
        min: scored_index::Bound,
        max: scored_index::Bound,
    ) -> Result<u32, String> {
        count(
            self.ask("index.removeRange", json!([index, bound(min), bound(max)]))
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
        if self.logged >= LOG_LINES {
            self.dropped_logs += 1;
            return;
        }
        self.logged += 1;
        let message = json!({
            "t": "log",
            "level": format!("{level:?}").to_lowercase(),
            "message": cut(message, LOG_TEXT_BYTES),
            "attributes": attributes.map(|text| cut(text, LOG_TEXT_BYTES)),
        });
        if !self.link.send(&message).await {
            self.dropped_logs += 1;
        }
    }
}
