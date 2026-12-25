//! The C1 sidecar: Wasmtime in a process of its own. Node keeps the queue and says which instance
//! takes which request; here every instance is one task that runs one request at a time.
//!
//! usage: plugin-sidecar --component <path> [--fd 3] [--cwasm <path>] [--cwasm-sha256 <hex>]
//!        [--threads 2] [--instances 2] [--max-memory-mib 128] [--run-limit-ms 1000] [--tick-ms 10]
//!        [--memory-limit data|as|count|none] [--memory-limit-mib 512] [--load-limit-mib 1024]
//!        [--max-frame-kib 4096] [--local-kv]
//!
//! `--fd` is one end of a socket pair made by the parent: there is no path anybody else could connect to.

mod host;
mod limits;
mod link;
mod plugin;
mod run_clock;

mod bindings {
    wasmtime::component::bindgen!({
        // The definition of the server itself, read by file name: there is no copy to fall behind
        path: "../plugin-sources/wit/world.wit",
        world: "backend-plugin",
        imports: { default: async },
        exports: { default: async },
    });
}

use std::collections::HashMap;
use std::os::fd::FromRawFd;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, anyhow};
use serde_json::{Value, json};
use tokio::net::UnixStream;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::host::Request;
use crate::link::{Link, read_frame};
use crate::plugin::{Instance, Loaded, Options, Outcome};

#[global_allocator]
static ALLOCATOR: limits::Counting = limits::Counting;

struct Arguments {
    fd: i32,
    component: PathBuf,
    cwasm: Option<PathBuf>,
    cwasm_sha256: Option<String>,
    threads: usize,
    tick: Duration,
    memory_kind: limits::Kind,
    memory_limit: usize,
    load_limit: usize,
    /// Set by this program itself after it compiled and started again: how long that took, and why a saved file was refused
    compiled_ms: Option<f64>,
    rejected: Option<String>,
    max_frame: usize,
    options: Options,
}

fn arguments() -> anyhow::Result<Arguments> {
    let mut found = HashMap::new();
    let mut local_kv = false;
    let mut rest = std::env::args().skip(1);
    while let Some(flag) = rest.next() {
        if flag == "--local-kv" {
            local_kv = true;
            continue;
        }
        let value = rest
            .next()
            .with_context(|| format!("{flag} needs a value"))?;
        found.insert(flag, value);
    }
    let mut take = |flag: &str| found.remove(flag);
    let number = |value: Option<String>, default: u64| -> anyhow::Result<u64> {
        Ok(match value {
            Some(value) => value.parse()?,
            None => default,
        })
    };
    let max_frame = (number(take("--max-frame-kib"), 4096)? << 10) as usize;
    let arguments = Arguments {
        fd: number(take("--fd"), 3)? as i32,
        component: take("--component")
            .context("--component is required")?
            .into(),
        cwasm: take("--cwasm").map(PathBuf::from),
        cwasm_sha256: take("--cwasm-sha256"),
        threads: number(take("--threads"), 2)? as usize,
        tick: Duration::from_millis(number(take("--tick-ms"), 10)?),
        memory_kind: limits::Kind::parse(&take("--memory-limit").unwrap_or_else(|| "data".into()))?,
        memory_limit: (number(take("--memory-limit-mib"), 512)? << 20) as usize,
        load_limit: (number(take("--load-limit-mib"), 1024)? << 20) as usize,
        max_frame,
        compiled_ms: take("--compiled-ms").map(|value| value.parse()).transpose()?,
        rejected: take("--rejected-cache"),
        options: Options {
            instances: number(take("--instances"), 2)? as u32,
            max_memory_bytes: (number(take("--max-memory-mib"), 128)? << 20) as usize,
            run_limit: Duration::from_millis(number(take("--run-limit-ms"), 1_000)?),
            // What one call may copy out of the guest (also what one result may hold)
            hostcall_bytes: max_frame,
            local_kv,
        },
    };
    if let Some(flag) = found.keys().next() {
        return Err(anyhow!("unknown flag {flag}"));
    }
    Ok(arguments)
}

struct Call {
    id: u64,
    function: String,
    args: Vec<Value>,
}

struct Server {
    loaded: Loaded,
    link: Link,
    options: Options,
}

/// Tells Node about a request whose task unwinds, so that it does not wait for the time limit
struct Running {
    link: Link,
    id: Option<u64>,
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Some(id) = self.id.filter(|_| std::thread::panicking()) {
            self.link.send_small(&json!({ "t": "done", "id": id, "ok": false, "trap": true, "error": "the sidecar failed while running this request" }));
        }
    }
}

fn done(id: u64, outcome: &Outcome, extra: Value) -> Value {
    let mut message = json!({ "t": "done", "id": id, "ok": outcome.ok, "trap": outcome.trap });
    if let Some(value) = &outcome.value {
        message[if outcome.ok { "value" } else { "error" }] = value.clone();
    }
    message["info"] = extra;
    message
}

/// Sends the end of a request; a result too large for a frame fails the request instead
async fn finish(link: &Link, id: u64, outcome: Outcome, extra: Value) {
    let message = done(id, &outcome, extra);
    drop(outcome);
    if !link.send(&message).await {
        link.send_small(&json!({ "t": "done", "id": id, "ok": false, "trap": false, "error": "the result is too large" }));
    }
}

fn micros(since: Instant) -> u64 {
    since.elapsed().as_micros() as u64
}

fn info(instance: &Instance) -> Value {
    let state = instance.state();
    json!({
        "hostCalls": state.host_calls,
        "runUs": state.clock.spent().as_micros() as u64,
        "linearMemoryBytes": state.limits.linear_memory_bytes,
        "refusedGrowths": state.limits.refused_growths,
        "droppedLogs": state.dropped_logs,
    })
}

/// One reused instance: instantiate, then take calls one at a time until dropped or trapped
async fn pooled(server: Arc<Server>, instance_id: u64, mut calls: mpsc::Receiver<Call>) {
    let started = Instant::now();
    let created = Instance::new(
        &server.loaded,
        instance_id,
        server.link.clone(),
        &server.options,
    )
    .await;
    let mut instance = match created {
        Ok(instance) => instance,
        Err(error) => {
            server.link.send_small(&json!({ "t": "createFailed", "inst": instance_id, "error": host::cut(format!("{error:?}"), 4 << 10) }));
            return;
        }
    };
    server.link.send_small(
        &json!({ "t": "created", "inst": instance_id, "instantiateUs": micros(started) }),
    );
    while let Some(call) = calls.recv().await {
        let request = Request {
            id: call.id,
            init: false,
        };
        let mut running = Running {
            link: server.link.clone(),
            id: Some(call.id),
        };
        let outcome = instance.call(request, &call.function, &call.args).await;
        running.id = None;
        let trap = outcome.trap;
        let extra = info(&instance);
        finish(&server.link, call.id, outcome, extra).await;
        if trap {
            break;
        }
    }
}

/// A new instance for one request: instantiate, `init`, the call, and away with it
async fn fresh(server: Arc<Server>, call: Call) {
    let _running = Running {
        link: server.link.clone(),
        id: Some(call.id),
    };
    let started = Instant::now();
    let created = Instance::new(&server.loaded, 0, server.link.clone(), &server.options).await;
    let mut instance = match created {
        Ok(instance) => instance,
        Err(error) => {
            server.link.send_small(&json!({ "t": "done", "id": call.id, "ok": false, "trap": true, "error": host::cut(format!("{error:?}"), 4 << 10) }));
            return;
        }
    };
    let instantiate_us = micros(started);
    let started = Instant::now();
    let init = instance
        .call(
            Request {
                id: call.id,
                init: true,
            },
            "init",
            &[],
        )
        .await;
    let init_us = micros(started);
    if !init.ok {
        let extra = info(&instance);
        finish(&server.link, call.id, init, extra).await;
        return;
    }
    let started = Instant::now();
    let request = Request {
        id: call.id,
        init: false,
    };
    let outcome = instance.call(request, &call.function, &call.args).await;
    let mut extra = info(&instance);
    extra["instantiateUs"] = json!(instantiate_us);
    extra["initUs"] = json!(init_us);
    extra["callUs"] = json!(micros(started));
    let started = Instant::now();
    drop(instance);
    extra["dropUs"] = json!(micros(started));
    finish(&server.link, call.id, outcome, extra).await;
}

fn call_of(message: &mut Value) -> Call {
    Call {
        id: message["id"].as_u64().unwrap_or(0),
        function: message["fn"].as_str().unwrap_or_default().to_string(),
        args: match message["args"].take() {
            Value::Array(args) => args,
            _ => Vec::new(),
        },
    }
}

struct Pooled {
    calls: mpsc::Sender<Call>,
    task: JoinHandle<()>,
}

/// Stops an instance and waits until it has gone, so that its place in the pools is free again
async fn stop(task: JoinHandle<()>) {
    // Ends a call that is still running, at its next yield or host call
    task.abort();
    let _ = task.await;
}

async fn serve(arguments: Arguments, loaded: Loaded) -> anyhow::Result<()> {
    // SAFETY: the parent gives this descriptor to this process alone, and nothing else here uses it
    let socket = unsafe { std::os::unix::net::UnixStream::from_raw_fd(arguments.fd) };
    socket.set_nonblocking(true)?;
    let socket = UnixStream::from_std(socket)?;
    let (mut input, output) = socket.into_split();
    let link = Link::start(output, arguments.max_frame);
    link.send(&json!({
        "t": "ready",
        "how": if arguments.compiled_ms.is_some() { "compiled" } else { loaded.how },
        "loadMs": arguments.compiled_ms.unwrap_or(loaded.load_ms),
        "imports": loaded.imports,
        "refused": loaded.refused,
        "cwasmSha256": loaded.cwasm_sha256,
        "rejectedCache": arguments.rejected.as_ref().or(loaded.rejected_cache.as_ref()),
        "memory": limits::status(),
    }))
    .await;
    let instances_allowed = arguments.options.instances as usize;
    let server = Arc::new(Server {
        loaded,
        link: link.clone(),
        options: arguments.options,
    });
    let mut instances: HashMap<u64, Pooled> = HashMap::new();
    let mut requests: HashMap<u64, JoinHandle<()>> = HashMap::new();
    while let Some(mut message) = read_frame(&mut input, arguments.max_frame).await? {
        let instance_id = message["inst"].as_u64().unwrap_or(0);
        match message["t"].as_str() {
            Some("ping") => link.send_small(&json!({ "t": "pong", "n": message["n"] })),
            Some("hostReply") => {
                let answer = if message["ok"].as_bool() == Some(true) {
                    Ok(message["value"].take())
                } else {
                    Err(message["value"].as_str().unwrap_or_default().to_string())
                };
                link.resolve(message["call"].as_u64().unwrap_or(u64::MAX), answer);
            }
            Some("call") => {
                let call = call_of(&mut message);
                let id = call.id;
                let sent = instances
                    .get(&instance_id)
                    .is_some_and(|pooled| pooled.calls.try_send(call).is_ok());
                if !sent {
                    link.send_small(&json!({ "t": "done", "id": id, "ok": false, "trap": true, "error": "no such instance" }));
                }
            }
            Some("fresh") => {
                let call = call_of(&mut message);
                requests.retain(|_, task| !task.is_finished());
                if requests.len() >= instances_allowed {
                    link.send_small(&json!({ "t": "done", "id": call.id, "ok": false, "trap": true, "error": "too many requests at once" }));
                } else {
                    let id = call.id;
                    requests.insert(id, tokio::spawn(fresh(server.clone(), call)));
                }
            }
            Some("cancel") => {
                if let Some(task) = requests.remove(&message["id"].as_u64().unwrap_or(0)) {
                    stop(task).await;
                }
            }
            Some("create") => {
                instances.retain(|_, pooled| !pooled.task.is_finished());
                if instances.len() >= instances_allowed {
                    link.send_small(&json!({ "t": "createFailed", "inst": instance_id, "error": "too many instances" }));
                    continue;
                }
                let (calls, queue) = mpsc::channel(1);
                let task = tokio::spawn(pooled(server.clone(), instance_id, queue));
                instances.insert(instance_id, Pooled { calls, task });
            }
            Some("drop") => {
                if let Some(pooled) = instances.remove(&instance_id) {
                    stop(pooled.task).await;
                }
            }
            Some("stats") => link.send_small(&json!({ "t": "stats", "memory": limits::status() })),
            _ => return Err(anyhow!("unknown message")),
        }
    }
    Ok(())
}

/// Runs this program again in place of itself, so that nothing of compiling counts against the limit of
/// the process that serves (the memory allocator keeps what was freed). The descriptor stays open.
fn start_again(loaded: &Loaded, sha256: &str) -> anyhow::Error {
    use std::os::unix::process::CommandExt;
    let mut arguments: Vec<String> = std::env::args().skip(1).collect();
    if let Some(at) = arguments.iter().position(|a| a == "--cwasm-sha256") {
        arguments.drain(at..(at + 2).min(arguments.len()));
    }
    arguments.extend(["--cwasm-sha256".into(), sha256.into()]);
    arguments.extend(["--compiled-ms".into(), loaded.load_ms.to_string()]);
    if let Some(reason) = &loaded.rejected_cache {
        arguments.extend(["--rejected-cache".into(), reason.clone()]);
    }
    // Only returns when it failed
    std::process::Command::new("/proc/self/exe")
        .args(arguments)
        .exec()
        .into()
}

fn main() -> anyhow::Result<()> {
    let arguments = arguments()?;
    // First of all, before anything of the plugin is read: a higher limit while it is compiled
    let load_limit = arguments.load_limit.max(arguments.memory_limit);
    limits::apply(arguments.memory_kind, load_limit)?;
    let loaded = plugin::load(
        &arguments.options,
        &arguments.component,
        arguments.cwasm.as_deref(),
        arguments.cwasm_sha256.as_deref(),
    )?;
    if loaded.how == "compiled" && arguments.compiled_ms.is_none() {
        if let Some(sha256) = &loaded.cwasm_sha256 {
            return Err(start_again(&loaded, sha256));
        }
    }
    limits::apply(arguments.memory_kind, arguments.memory_limit)?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(arguments.threads)
        .max_blocking_threads(2)
        .enable_all()
        .build()?;
    let engine = loaded.engine.clone();
    let tick = arguments.tick;
    std::thread::Builder::new()
        .stack_size(64 << 10)
        .spawn(move || {
            loop {
                std::thread::sleep(tick);
                engine.increment_epoch();
            }
        })?;
    // The socket is read on a worker too, so that only `--threads` threads do the work
    runtime.block_on(async { tokio::spawn(serve(arguments, loaded)).await })?
}
