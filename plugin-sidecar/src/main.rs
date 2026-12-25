//! The plugin sidecar: Wasmtime in a process of its own. Node keeps the queue and says which instance
//! takes which request; here every instance is one task that runs one request at a time.
//!
//! usage: plugin-sidecar describe
//!        plugin-sidecar --component <path> --fd <n> <every limit, see `REQUIRED`>
//!        [--cwasm <path> [--cwasm-sha256 <hex>]]
//!
//! `--fd` is one end of a socket pair made by the parent: there is no path anybody else could connect to.
//! No limit has a default: the values live in one table, on the side that starts this program.
//! The frames on the socket are described in `frames.md`.

mod describe;
mod host;
mod limits;
mod link;
mod plugin;
mod process;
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
use tokio::net::unix::OwnedReadHalf;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::host::{Record, RequestLimits};
use crate::link::{Link, read_frame};
use crate::plugin::{
    Instance, Invocation, Loaded, MEMORY_RESERVATION, NotCreated, Options, Outcome, STALE_TEXT, Why,
};

/// The largest `--max-frame-kib` (1GiB): far over anything the server sends, and twice it still counts
const MAX_FRAME_KIB: usize = 1 << 20;

/// Every one of them must be given
const REQUIRED: [&str; 18] = [
    "--fd",
    "--component",
    "--threads",
    "--tick-ms",
    "--instances",
    "--max-memory-mib",
    "--run-limit-ms",
    "--memory-limit-mib",
    "--load-limit-mib",
    "--max-frame-kib",
    "--host-copy-kib",
    "--max-handles",
    "--table-elements",
    "--max-random-bytes",
    "--max-log-lines",
    "--max-log-text-bytes",
    "--max-request-sent-kib",
    "--max-request-reply-kib",
];

struct Arguments {
    fd: i32,
    component: PathBuf,
    cwasm: Option<PathBuf>,
    cwasm_sha256: Option<String>,
    threads: usize,
    tick: Duration,
    memory_limit: usize,
    load_limit: usize,
    /// Set by this program itself after it compiled and started again: how long that took, and why a saved file was refused
    compiled_ms: Option<f64>,
    rejected: Option<String>,
    max_frame: usize,
    options: Options,
}

fn arguments(given: impl Iterator<Item = String>) -> anyhow::Result<Arguments> {
    let mut found = HashMap::new();
    let mut rest = given;
    while let Some(flag) = rest.next() {
        let value = rest
            .next()
            .with_context(|| format!("{flag} needs a value"))?;
        found.insert(flag, value);
    }
    let missing: Vec<&str> = REQUIRED
        .into_iter()
        .filter(|flag| !found.contains_key(*flag))
        .collect();
    anyhow::ensure!(
        missing.is_empty(),
        "missing required arguments: {}",
        missing.join(", ")
    );
    let mut take = |flag: &str| found.remove(flag);
    // `count << shift`, refused rather than wrapped
    fn number(flag: &str, value: Option<String>, shift: u32) -> anyhow::Result<u64> {
        let value = value.with_context(|| format!("{flag} is required"))?;
        let count: u64 = value
            .parse()
            .with_context(|| format!("{flag} is not a whole number: {value}"))?;
        count
            .checked_mul(1 << shift)
            .with_context(|| format!("{flag} is too large: {value}"))
    }
    macro_rules! count {
        ($flag:literal, $shift:literal) => {
            number($flag, take($flag), $shift)?
        };
    }
    let max_handles = count!("--max-handles", 0) as usize;
    let arguments = Arguments {
        fd: i32::try_from(count!("--fd", 0))?,
        component: take("--component")
            .context("--component is required")?
            .into(),
        cwasm: take("--cwasm").map(PathBuf::from),
        cwasm_sha256: take("--cwasm-sha256"),
        threads: count!("--threads", 0) as usize,
        tick: Duration::from_millis(count!("--tick-ms", 0)),
        memory_limit: count!("--memory-limit-mib", 20) as usize,
        load_limit: count!("--load-limit-mib", 20) as usize,
        compiled_ms: take("--compiled-ms")
            .map(|value| value.parse())
            .transpose()?,
        rejected: take("--rejected-cache"),
        max_frame: count!("--max-frame-kib", 10) as usize,
        options: Options {
            instances: u32::try_from(count!("--instances", 0))?,
            max_memory_bytes: count!("--max-memory-mib", 20) as usize,
            run_limit: Duration::from_millis(count!("--run-limit-ms", 0)),
            hostcall_bytes: count!("--host-copy-kib", 10) as usize,
            max_handles,
            table_elements: count!("--table-elements", 0) as usize,
            request: RequestLimits {
                log_lines: u32::try_from(count!("--max-log-lines", 0))?,
                log_text_bytes: count!("--max-log-text-bytes", 0) as usize,
                sent_bytes: count!("--max-request-sent-kib", 10),
                reply_bytes: count!("--max-request-reply-kib", 10),
                // NOTE: one number bounds both kinds of host object a guest can pile up
                resources: max_handles,
                random_bytes: count!("--max-random-bytes", 0),
            },
        },
    };
    if let Some(flag) = found.keys().next() {
        return Err(anyhow!("unknown flag {flag}"));
    }
    anyhow::ensure!(arguments.threads > 0, "--threads must be at least 1");
    anyhow::ensure!(
        arguments.max_frame > 0,
        "--max-frame-kib must be at least 1"
    );
    anyhow::ensure!(
        arguments.max_frame <= MAX_FRAME_KIB << 10,
        "--max-frame-kib must not be over {MAX_FRAME_KIB}"
    );
    anyhow::ensure!(!arguments.tick.is_zero(), "--tick-ms must be at least 1");
    anyhow::ensure!(
        arguments.options.instances > 0,
        "--instances must be at least 1"
    );
    anyhow::ensure!(
        arguments.options.max_memory_bytes <= MEMORY_RESERVATION,
        "--max-memory-mib must not be over {}",
        MEMORY_RESERVATION >> 20
    );
    Ok(arguments)
}

struct Call {
    id: u64,
    invocation: Invocation,
    deadline_ns: u64,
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
            let outcome = Outcome::failed(
                Why::Trap,
                json!("the sidecar failed while running this request"),
            );
            self.link.send_small(&done(id, &outcome, Value::Null));
        }
    }
}

fn done(id: u64, outcome: &Outcome, info: Value) -> Value {
    let mut message = json!({
        "t": "done",
        "id": id,
        "ok": outcome.ok,
        "trap": outcome.why.ends_instance(),
        "why": outcome.why.name(),
        "info": info,
    });
    if let Some(value) = &outcome.value {
        message[if outcome.ok { "value" } else { "error" }] = value.clone();
    }
    message
}

/// Sends the end of a request and returns how it ended. A result too large for a frame fails the
/// request instead; one that would take the request over what it may send ends it with `limit`.
async fn finish(
    link: &Link,
    mut record: Record,
    limits: &RequestLimits,
    outcome: Outcome,
    info: Value,
) -> Why {
    let (id, why) = (record.id, outcome.why);
    let frame = link.frame(&done(id, &outcome, info));
    drop(outcome);
    let Some(frame) = frame else {
        let outcome = Outcome::failed(why, json!("the result is too large"));
        link.send_small(&done(id, &outcome, Value::Null));
        return why;
    };
    // What the sidecar itself says about a failed request is short and is always sent
    if why == Why::Answer && !record.may_send(frame.len(), limits) {
        let outcome = Outcome::failed(Why::Limit, json!(host::SENT_LIMIT));
        link.send_small(&done(id, &outcome, Value::Null));
        return Why::Limit;
    }
    link.push(frame).await;
    why
}

/// The end of a call that no instance takes
fn no_instance() -> Outcome {
    Outcome::failed(Why::Refused, json!("no such instance"))
}

/// Answers the calls that wait for an instance that will not take them, so that every `call` of an
/// instance that was not dropped gets its `done`
async fn refuse_waiting(link: &Link, calls: &mut mpsc::Receiver<Call>) {
    // From here on `try_send` fails, and whoever reads the next `call` answers it
    calls.close();
    // `None` comes only when nothing is left, also no call whose `try_send` has taken its place and not
    // yet put it there (`try_recv` would call that empty, and the call would get no answer)
    while let Some(call) = calls.recv().await {
        link.send_small(&done(call.id, &no_instance(), Value::Null));
    }
}

fn micros(since: Instant) -> u64 {
    since.elapsed().as_micros() as u64
}

fn info(instance: &Instance, record: &Record) -> Value {
    let state = instance.state();
    json!({
        "hostCalls": record.host_calls,
        "runUs": record.clock.spent().as_micros() as u64,
        "linearMemoryBytes": state.limits.linear_memory_bytes,
        "refusedGrowths": state.limits.refused_growths,
        "logLines": record.log_lines,
        "droppedLogs": record.dropped_logs,
        "sentBytes": record.sent_bytes,
        "replyBytes": record.reply_bytes,
    })
}

fn create_failed(instance: u64, why: &str, error: &str) -> Value {
    json!({ "t": "createFailed", "inst": instance, "why": why, "error": error })
}

/// One reused instance: instantiate, then take calls one at a time until dropped or ended
async fn pooled(
    server: Arc<Server>,
    instance_id: u64,
    deadline_ns: u64,
    mut calls: mpsc::Receiver<Call>,
) {
    let started = Instant::now();
    let created = Instance::new(
        &server.loaded,
        instance_id,
        server.link.clone(),
        &server.options,
        deadline_ns,
    )
    .await;
    let mut instance = match created {
        Ok(instance) => instance,
        Err(NotCreated::Stale) => {
            server
                .link
                .send_small(&create_failed(instance_id, "stale", STALE_TEXT));
            refuse_waiting(&server.link, &mut calls).await;
            return;
        }
        Err(NotCreated::Failed(error)) => {
            server
                .link
                .send_small(&create_failed(instance_id, "failed", &error));
            refuse_waiting(&server.link, &mut calls).await;
            return;
        }
    };
    server.link.send_small(
        &json!({ "t": "created", "inst": instance_id, "instantiateUs": micros(started) }),
    );
    while let Some(call) = calls.recv().await {
        let mut running = Running {
            link: server.link.clone(),
            id: Some(call.id),
        };
        let (outcome, record) = instance
            .call(call.id, &call.invocation, call.deadline_ns)
            .await;
        running.id = None;
        let info = info(&instance, &record);
        let why = finish(&server.link, record, &server.options.request, outcome, info).await;
        if why.ends_instance() {
            break;
        }
    }
    refuse_waiting(&server.link, &mut calls).await;
}

/// A field every frame of its kind carries
fn whole(message: &Value, field: &str) -> anyhow::Result<u64> {
    message[field]
        .as_u64()
        .with_context(|| format!("a frame without the whole number `{field}`"))
}

/// The end of the permit: nanoseconds of `CLOCK_MONOTONIC` as `{"$u64":"…"}`
fn deadline(message: &Value) -> anyhow::Result<u64> {
    message["deadline"]["$u64"]
        .as_str()
        .and_then(|text| text.parse().ok())
        .context("a frame without its `deadline`")
}

/// The number of a `call` and what it asks for. `Err` inside: the frame can be read, but what it
/// names is no call of the plugin.
fn call_of(message: &mut Value) -> anyhow::Result<(u64, Result<Call, String>)> {
    let id = whole(message, "id")?;
    let deadline_ns = deadline(message)?;
    let function = message["fn"]
        .as_str()
        .context("a call without `fn`")?
        .to_string();
    let Value::Array(args) = message["args"].take() else {
        return Err(anyhow!("a call without `args`"));
    };
    let call = Invocation::new(&function, args).map(|invocation| Call {
        id,
        invocation,
        deadline_ns,
    });
    Ok((id, call))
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
    // SAFETY: the parent gives this descriptor to this process alone, and nothing else here reads it
    let socket = unsafe { std::os::unix::net::UnixStream::from_raw_fd(arguments.fd) };
    socket.set_nonblocking(true)?;
    let socket = UnixStream::from_std(socket)?;
    let (mut input, output) = socket.into_split();
    let link = Link::start(output, arguments.max_frame);
    match converse(&mut input, &link, arguments, loaded).await {
        // The server closed the channel: the same end as when the watcher of the parent sees it first
        Ok(()) => process::end_now(process::PARENT_CLOSED),
        // Said, and the process ended, while the channel is still open, so that the server does not
        // see it close before the reason is there
        Err(error) => process::end(1, &format!("Error: {error:?}")),
    }
}

/// Says `ready` and then does what the frames say until Node closes the channel
async fn converse(
    input: &mut OwnedReadHalf,
    link: &Link,
    arguments: Arguments,
    loaded: Loaded,
) -> anyhow::Result<()> {
    let said = link
        .send(&json!({
            "t": "ready",
            "how": if arguments.compiled_ms.is_some() { "compiled" } else { loaded.how },
            "loadMs": arguments.compiled_ms.unwrap_or(loaded.load_ms),
            "imports": loaded.imports,
            "refused": loaded.refused,
            "cwasmSha256": loaded.cwasm_sha256,
            "rejectedCache": arguments.rejected.as_ref().or(loaded.rejected_cache.as_ref()),
            "compatibility": plugin::compatibility(&loaded.engine),
            "memory": limits::status(),
        }))
        .await;
    anyhow::ensure!(
        said,
        "`ready` does not fit a frame of {} bytes",
        arguments.max_frame
    );
    let instances_allowed = arguments.options.instances as usize;
    let server = Arc::new(Server {
        loaded,
        link: link.clone(),
        options: arguments.options,
    });
    let mut instances: HashMap<u64, Pooled> = HashMap::new();
    while let Some((mut message, frame_bytes)) = read_frame(input, arguments.max_frame).await? {
        match message["t"].as_str() {
            Some("ping") => link.send_small(&json!({ "t": "pong", "n": message["n"] })),
            Some("hostReply") => {
                let call = whole(&message, "call")?;
                // `undefined` of Node leaves the field out: that is the answer `null`
                let answer = if message["ok"].as_bool() == Some(true) {
                    Ok(message["value"].take())
                } else {
                    Err(message["value"].as_str().unwrap_or_default().to_string())
                };
                link.resolve(call, answer, frame_bytes);
            }
            Some("call") => {
                let instance_id = whole(&message, "inst")?;
                let (id, call) = call_of(&mut message)?;
                // What cannot be run is answered here, and no instance sees it
                let not_run = match call {
                    Err(reason) => Some(Outcome::refused(&reason)),
                    Ok(call) => {
                        let sent = instances
                            .get(&instance_id)
                            .is_some_and(|pooled| pooled.calls.try_send(call).is_ok());
                        (!sent).then(no_instance)
                    }
                };
                if let Some(outcome) = not_run {
                    link.send_small(&done(id, &outcome, Value::Null));
                }
            }
            Some("create") => {
                let instance_id = whole(&message, "inst")?;
                let deadline_ns = deadline(&message)?;
                instances.retain(|_, pooled| !pooled.task.is_finished());
                if instances.len() >= instances_allowed {
                    let why = Why::Refused.name();
                    link.send_small(&create_failed(instance_id, why, "too many instances"));
                    continue;
                }
                let (calls, queue) = mpsc::channel(1);
                let task = tokio::spawn(pooled(server.clone(), instance_id, deadline_ns, queue));
                instances.insert(instance_id, Pooled { calls, task });
            }
            Some("drop") => {
                if let Some(pooled) = instances.remove(&whole(&message, "inst")?) {
                    stop(pooled.task).await;
                }
            }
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

fn main() {
    // A panic is said the same way as every other reason
    std::panic::set_hook(Box::new(|panic| process::report(&panic.to_string())));
    if let Err(error) = run() {
        process::end(1, &format!("Error: {error:?}"));
    }
}

fn run() -> anyhow::Result<()> {
    if std::env::args().skip(1).eq(["describe"]) {
        println!("{}", describe::answer()?);
        return Ok(());
    }
    let arguments = arguments(std::env::args().skip(1))?;
    process::harden()?;
    // Before anything of the plugin is read: a higher limit while it is compiled
    limits::apply(arguments.load_limit.max(arguments.memory_limit))?;
    process::confine();
    // From here on the death of the parent ends the process, also while it compiles
    process::die_with_parent(arguments.fd).context("cannot use --fd")?;
    process::watch_parent(arguments.fd).context("cannot use --fd")?;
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
    limits::apply(arguments.memory_limit)?;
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
    match runtime.block_on(async { tokio::spawn(serve(arguments, loaded)).await }) {
        Ok(served) => served,
        // The serving task broke: said and ended here, before the runtime closes the channel
        Err(error) => process::end(1, &format!("Error: {error:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<(&'static str, &'static str)> {
        REQUIRED
            .into_iter()
            .map(|flag| {
                let value = match flag {
                    "--component" => "plugin.wasm",
                    "--max-memory-mib" => "128",
                    _ => "3",
                };
                (flag, value)
            })
            .collect()
    }

    fn parse(given: &[(&str, &str)]) -> anyhow::Result<Arguments> {
        arguments(
            given
                .iter()
                .flat_map(|(flag, value)| [flag.to_string(), value.to_string()]),
        )
    }

    #[test]
    fn all_limits_given_start_the_program() {
        let arguments = parse(&all()).expect("arguments");
        assert_eq!(arguments.options.max_memory_bytes, 128 << 20);
        assert_eq!(arguments.options.request.sent_bytes, 3 << 10);
        assert_eq!(arguments.options.request.resources, 3);
    }

    #[test]
    fn each_limit_left_out_is_named() {
        for (i, flag) in REQUIRED.into_iter().enumerate() {
            let mut given = all();
            given.remove(i);
            let error = parse(&given).err().expect(flag).to_string();
            assert_eq!(error, format!("missing required arguments: {flag}"));
        }
    }

    #[test]
    fn a_memory_limit_over_the_reservation_is_refused() {
        let mut given = all();
        for pair in &mut given {
            if pair.0 == "--max-memory-mib" {
                pair.1 = "129";
            }
        }
        let error = parse(&given).err().expect("an error").to_string();
        assert_eq!(error, "--max-memory-mib must not be over 128");
    }

    #[test]
    fn a_largest_frame_of_nothing_is_refused() {
        let mut given = all();
        for pair in &mut given {
            if pair.0 == "--max-frame-kib" {
                pair.1 = "0";
            }
        }
        let error = parse(&given).err().expect("an error").to_string();
        assert_eq!(error, "--max-frame-kib must be at least 1");
    }

    #[test]
    fn a_largest_frame_over_a_gibibyte_is_refused() {
        for (kib, refused) in [
            ("1048576", false),
            ("1048577", true),
            ("18014398509481983", true),
        ] {
            let mut given = all();
            for pair in &mut given {
                if pair.0 == "--max-frame-kib" {
                    pair.1 = kib;
                }
            }
            let error = parse(&given).err().map(|error| error.to_string());
            let expected = refused.then(|| "--max-frame-kib must not be over 1048576".to_string());
            assert_eq!(error, expected, "{kib}");
        }
    }

    #[tokio::test]
    async fn a_call_on_its_way_as_the_instance_ends_is_answered() {
        use tokio::io::AsyncReadExt;
        let (ours, mut theirs) = UnixStream::pair().expect("a socket pair");
        let link = Link::start(ours.into_split().1, 1 << 16);
        let (calls, mut queue) = mpsc::channel(1);
        // the first of the two steps of `try_send`: the place is taken, the call is not yet in it
        let place = calls.reserve().await.expect("a place");
        let refusing = tokio::spawn(async move { refuse_waiting(&link, &mut queue).await });
        tokio::task::yield_now().await;
        place.send(Call {
            id: 7,
            invocation: Invocation::Init,
            deadline_ns: 0,
        });
        refusing.await.expect("the refusing task");
        let length = theirs.read_u32_le().await.expect("an answer");
        let mut body = vec![0; length as usize];
        theirs.read_exact(&mut body).await.expect("a body");
        let frame: Value = serde_json::from_slice(&body).expect("JSON");
        assert_eq!(
            (&frame["id"], &frame["why"]),
            (&json!(7), &json!("refused"))
        );
    }

    #[test]
    fn a_call_of_nothing_the_plugin_has_is_refused() {
        let mut message = json!({ "t": "call", "inst": 1, "id": 9, "fn": "nope", "args": [], "deadline": { "$u64": "1" } });
        let (id, call) = call_of(&mut message).expect("a frame that can be read");
        let reason = call.err().expect("no call");
        let frame = done(id, &Outcome::refused(&reason), Value::Null);
        assert_eq!(
            frame,
            json!({ "t": "done", "id": 9, "ok": false, "trap": false, "why": "refused", "error": "unknown function nope", "info": null })
        );
    }

    #[test]
    fn a_call_that_was_not_run_ends_no_instance() {
        let frame = done(1, &no_instance(), Value::Null);
        assert_eq!(
            (&frame["why"], &frame["ok"], &frame["trap"], &frame["info"]),
            (
                &json!("refused"),
                &json!(false),
                &json!(false),
                &Value::Null
            )
        );
    }

    #[test]
    fn the_removed_flags_are_unknown() {
        for flag in ["--local-kv", "--memory-limit", "--fresh"] {
            let mut given = all();
            given.push((flag, "1"));
            let error = parse(&given).err().expect(flag).to_string();
            assert_eq!(error, format!("unknown flag {flag}"));
        }
    }
}
