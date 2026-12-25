//! The engine, the component and the linker, and one instance of the plugin in a store of its own.
//! The engine allows only what the plugins built today need, and sizes its pools from the number of
//! instances and the limit of one instance.

use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::Path;
use std::time::{Duration, Instant};

use anyhow::Context;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use wasmtime::component::{Component, HasSelf, Linker};
use wasmtime::{
    CallHook, Config, Engine, InstanceAllocationStrategy, PoolingAllocationConfig, Store,
    UpdateDeadline, WasmFeatures,
};
use wasmtime_wasi::cli::{WasiCli, WasiCliView};
use wasmtime_wasi::filesystem::{WasiFilesystem, WasiFilesystemView};
use wasmtime_wasi::p2::bindings::{cli, filesystem};

use crate::bindings::exports::handler::Failure;
use crate::bindings::{BackendPlugin, BackendPluginPre};
use crate::host::{Limits, Record, RequestLimits, State, cut};
use crate::link::Link;
use crate::process;
use crate::run_clock::RunClock;

/// The interfaces the host gives a component today (`WASI_ALLOWED` of `plugin-worker.ts`)
const WASI_ALLOWED: [&str; 6] = [
    "wasi:cli/",
    "wasi:clocks/",
    "wasi:filesystem/",
    "wasi:io/",
    "wasi:random/",
    "wasi:http/types",
];

/// Of one component instance. The JavaScript components need several core modules (the engine and the
/// WASI adapters) sharing one memory; the numbers were found by loading the components built today.
const CORE_INSTANCES: u32 = 32;
const MEMORIES: u32 = 1;
const TABLES: u32 = 16;
/// Address space set aside for every linear memory, and so the largest limit an instance can have.
/// It is part of the machine code, therefore it is the same whatever limit is declared.
pub const MEMORY_RESERVATION: usize = 128 << 20;
/// Longest error text of a trap or of the plugin itself passed back
const ERROR_TEXT_BYTES: usize = 4 << 10;
/// Largest saved machine code that is read
const MAX_CWASM_BYTES: u64 = 256 << 20;

#[derive(Clone)]
pub struct Options {
    pub instances: u32,
    /// The most one instance's memories and tables may hold, at most `MEMORY_RESERVATION`
    pub max_memory_bytes: usize,
    pub run_limit: Duration,
    /// What one call may copy out of the guest (also what one result may hold)
    pub hostcall_bytes: usize,
    /// Component-model handles one store may have live
    pub max_handles: usize,
    pub table_elements: usize,
    pub request: RequestLimits,
}

pub struct Loaded {
    pre: BackendPluginPre<State>,
    pub engine: Engine,
    pub how: &'static str,
    pub load_ms: f64,
    pub imports: Vec<String>,
    /// Imported interfaces outside what the host gives; each is filled with a trap
    pub refused: Vec<String>,
    /// Of the machine code that is now saved, for Node to remember
    pub cwasm_sha256: Option<String>,
    /// Why a saved file was not read
    pub rejected_cache: Option<String>,
}

pub fn engine(options: &Options) -> wasmtime::Result<Engine> {
    let n = options.instances;
    let mut pool = PoolingAllocationConfig::default();
    pool.total_component_instances(n)
        .total_core_instances(n * CORE_INSTANCES)
        .total_memories(n * MEMORIES)
        .total_tables(n * TABLES)
        .total_stacks(n)
        .max_core_instances_per_component(CORE_INSTANCES)
        .max_memories_per_component(MEMORIES)
        .max_tables_per_component(TABLES)
        .max_memories_per_module(1)
        .max_tables_per_module(1)
        .max_component_instance_size(1 << 20)
        .max_core_instance_size(1 << 20)
        .table_elements(options.table_elements)
        .max_memory_size(options.max_memory_bytes);
    let mut config = Config::new();
    // Everything off, then what is needed on: a proposal a later engine adds stays off. What is on is what
    // the toolchains of today's plugins emit by default (without it some of them do not validate)
    config
        .wasm_features(WasmFeatures::all(), false)
        .wasm_features(
            WasmFeatures::MUTABLE_GLOBAL
                | WasmFeatures::SATURATING_FLOAT_TO_INT
                | WasmFeatures::SIGN_EXTENSION
                | WasmFeatures::MULTI_VALUE
                | WasmFeatures::BULK_MEMORY
                | WasmFeatures::REFERENCE_TYPES
                | WasmFeatures::FLOATS
                | WasmFeatures::COMPONENT_MODEL,
            true,
        )
        .epoch_interruption(true)
        .max_wasm_stack(512 << 10)
        .async_stack_size(1 << 20)
        .memory_reservation(MEMORY_RESERVATION as u64)
        .memory_reservation_for_growth(0)
        .allocation_strategy(InstanceAllocationStrategy::Pooling(pool));
    Engine::new(&config)
}

/// Feeds what the engine says decides its machine code into SHA-256
struct Digester(Sha256);

impl Hasher for Digester {
    fn write(&mut self, bytes: &[u8]) {
        self.0.update(bytes);
    }

    fn finish(&self) -> u64 {
        unreachable!("the digest is taken from the SHA-256, not from here")
    }
}

/// Equal for two engines that can read each other's saved machine code
pub fn compatibility(engine: &Engine) -> String {
    let mut digester = Digester(Sha256::new());
    engine.precompile_compatibility_hash().hash(&mut digester);
    hex(&digester.0.finalize())
}

fn linker(engine: &Engine, component: &Component) -> wasmtime::Result<Linker<State>> {
    let mut linker = Linker::<State>::new(engine);
    // Added one by one: `add_to_linker_async` would also offer the sockets
    wasmtime_wasi::p2::add_to_linker_proxy_interfaces_async(&mut linker)?;
    filesystem::types::add_to_linker::<State, WasiFilesystem>(&mut linker, State::filesystem)?;
    filesystem::preopens::add_to_linker::<State, WasiFilesystem>(&mut linker, State::filesystem)?;
    cli::terminal_input::add_to_linker::<State, WasiCli>(&mut linker, State::cli)?;
    cli::terminal_output::add_to_linker::<State, WasiCli>(&mut linker, State::cli)?;
    cli::terminal_stdin::add_to_linker::<State, WasiCli>(&mut linker, State::cli)?;
    cli::terminal_stdout::add_to_linker::<State, WasiCli>(&mut linker, State::cli)?;
    cli::terminal_stderr::add_to_linker::<State, WasiCli>(&mut linker, State::cli)?;
    BackendPlugin::add_to_linker::<State, HasSelf<State>>(&mut linker, |state| state)?;
    // Whatever is left (`wasi:http/types`, or anything refused) traps when called
    linker.define_unknown_imports_as_traps(component)?;
    Ok(linker)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The saved machine code, only if it is byte for byte what Node remembers. It is read once into this
/// process and checked there, so it cannot change between the check and the use.
fn saved(engine: &Engine, path: &Path, expected: &str) -> anyhow::Result<Component> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take(MAX_CWASM_BYTES)
        .read_to_end(&mut bytes)?;
    anyhow::ensure!(
        hex(&Sha256::digest(&bytes)) == expected,
        "the saved file is not the one that was written"
    );
    // SAFETY: the bytes are those this program wrote from `Component::serialize` (checked above)
    unsafe { Component::deserialize(engine, &bytes) }.map_err(|error| anyhow::anyhow!("{error:?}"))
}

/// Writes the file for this user only
fn save(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temporary)
        .with_context(|| format!("cannot create {}", temporary.display()))?
        .write_all(bytes)?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

/// Compiles the component, or loads the machine code saved by an earlier run of this same binary
pub fn load(
    options: &Options,
    component_path: &Path,
    cwasm_path: Option<&Path>,
    cwasm_sha256: Option<&str>,
) -> anyhow::Result<Loaded> {
    let failed =
        |error: wasmtime::Error| anyhow::anyhow!("{}", cut(format!("{error:?}"), ERROR_TEXT_BYTES));
    let engine = engine(options).map_err(failed)?;
    let started = Instant::now();
    let mut rejected_cache = None;
    let mut component = None;
    let mut sha = None;
    if let Some(path) = cwasm_path.filter(|path| path.symlink_metadata().is_ok()) {
        let read = cwasm_sha256
            .context("there is no record of this file")
            .and_then(|expected| saved(&engine, path, expected));
        match read {
            Ok(found) => {
                component = Some(found);
                sha = cwasm_sha256.map(str::to_string);
            }
            Err(error) => {
                rejected_cache = Some(cut(error.to_string(), ERROR_TEXT_BYTES));
                // Kept beside the new one, to be looked at
                let aside = path.with_extension(format!("rejected-{}", std::process::id()));
                std::fs::rename(path, aside)?;
            }
        }
    }
    let how = if component.is_some() {
        "deserialized"
    } else {
        "compiled"
    };
    let component = match component {
        Some(component) => component,
        None => {
            let component = Component::from_file(&engine, component_path).map_err(failed)?;
            if let Some(path) = cwasm_path {
                let bytes = component.serialize().map_err(failed)?;
                save(path, &bytes)?;
                sha = Some(hex(&Sha256::digest(&bytes)));
            }
            component
        }
    };
    let load_ms = started.elapsed().as_secs_f64() * 1000.0;
    let imports: Vec<String> = component
        .component_type()
        .imports(&engine)
        .map(|(name, _)| name.to_string())
        .collect();
    let refused = imports
        .iter()
        .filter(|name| name.starts_with("wasi:"))
        .filter(|name| !WASI_ALLOWED.iter().any(|prefix| name.starts_with(prefix)))
        .cloned()
        .collect();
    let pre = BackendPluginPre::new(
        linker(&engine, &component)
            .map_err(failed)?
            .instantiate_pre(&component)
            .map_err(failed)?,
    )
    .map_err(failed)?;
    Ok(Loaded {
        pre,
        engine,
        how,
        load_ms,
        imports,
        refused,
        cwasm_sha256: sha,
        rejected_cache,
    })
}

pub struct Instance {
    store: Store<State>,
    plugin: BackendPlugin,
    /// Shared with the hooks of the store and reset for every request
    clock: RunClock,
}

/// How a request ended
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Why {
    /// The plugin answered: a result, or a failure of its own
    Answer,
    /// The guest broke off
    Trap,
    /// A limit of the request was reached
    Limit,
    /// The permit had ended before any plugin code was started
    Stale,
    /// The sidecar did not run it: no instance takes it, or it names a function or gives arguments the
    /// plugin does not have. The instance, if there is one, is as before.
    Refused,
}

impl Why {
    pub fn name(self) -> &'static str {
        match self {
            Why::Answer => "answer",
            Why::Trap => "trap",
            Why::Limit => "limit",
            Why::Stale => "stale",
            Why::Refused => "refused",
        }
    }

    /// The instance cannot be used again
    pub fn ends_instance(self) -> bool {
        matches!(self, Why::Trap | Why::Limit)
    }
}

pub const STALE_TEXT: &str = "the permit had ended: no plugin code was started";

/// How a call of an export ended
pub struct Outcome {
    pub ok: bool,
    pub why: Why,
    /// The result when `ok`, otherwise what went wrong. `None` for a function that returns nothing.
    pub value: Option<Value>,
}

impl Outcome {
    fn value(value: Option<Value>) -> Self {
        Outcome {
            ok: true,
            why: Why::Answer,
            value,
        }
    }

    pub fn failed(why: Why, value: Value) -> Self {
        Outcome {
            ok: false,
            why,
            value: Some(value),
        }
    }

    /// The end of a call that was not run
    pub fn refused(reason: &str) -> Self {
        Outcome::failed(
            Why::Refused,
            json!(cut(reason.to_string(), ERROR_TEXT_BYTES)),
        )
    }

    fn trapped(error: &wasmtime::Error) -> Self {
        Outcome::failed(
            Why::Trap,
            json!(cut(format!("{error:?}"), ERROR_TEXT_BYTES)),
        )
    }
}

fn unit(result: Result<(), String>) -> Outcome {
    match result {
        Ok(()) => Outcome::value(None),
        Err(message) => Outcome::failed(Why::Answer, json!(cut(message, ERROR_TEXT_BYTES))),
    }
}

/// A call of an export with the arguments it takes. It is made before any instance is looked at, so
/// that a name or an argument the plugin does not have runs none of its code.
#[derive(Debug, PartialEq, Eq)]
pub enum Invocation {
    Init,
    HandleRequest {
        endpoint: String,
        caller: Option<String>,
        params: String,
    },
    OnEvent {
        name: String,
        payload: String,
    },
    OnTimer {
        name: String,
    },
}

impl Invocation {
    /// What is wrong, when this is not a call of the plugin. Arguments past those a function takes are
    /// not looked at.
    pub fn new(function: &str, mut args: Vec<Value>) -> Result<Self, String> {
        // Moved out of the frame: the parameters of a request can be large
        let mut given = |i: usize| args.get_mut(i).map(Value::take);
        let missing = |i: usize| format!("argument {i} of {function} is missing");
        Ok(match function {
            "init" => Invocation::Init,
            "handleRequest" => {
                let Some(Value::String(endpoint)) = given(0) else {
                    return Err(missing(0));
                };
                let caller = match given(1) {
                    None | Some(Value::Null) => None,
                    Some(Value::String(caller)) => Some(caller),
                    Some(_) => {
                        return Err(format!(
                            "argument 1 of {function} is neither a string nor null"
                        ));
                    }
                };
                let Some(Value::String(params)) = given(2) else {
                    return Err(missing(2));
                };
                Invocation::HandleRequest {
                    endpoint,
                    caller,
                    params,
                }
            }
            "onEvent" => {
                let Some(Value::String(name)) = given(0) else {
                    return Err(missing(0));
                };
                let Some(Value::String(payload)) = given(1) else {
                    return Err(missing(1));
                };
                Invocation::OnEvent { name, payload }
            }
            "onTimer" => {
                let Some(Value::String(name)) = given(0) else {
                    return Err(missing(0));
                };
                Invocation::OnTimer { name }
            }
            _ => return Err(format!("unknown function {function}")),
        })
    }
}

/// Why no instance was made
pub enum NotCreated {
    Stale,
    Failed(String),
}

impl Instance {
    /// Instantiating runs code of the plugin, so it needs a permit that has not ended
    pub async fn new(
        loaded: &Loaded,
        instance: u64,
        link: Link,
        options: &Options,
        deadline_ns: u64,
    ) -> Result<Self, NotCreated> {
        let failed = |error: wasmtime::Error| {
            NotCreated::Failed(cut(format!("{error:?}"), ERROR_TEXT_BYTES))
        };
        let clock = RunClock::default();
        let limits = Limits::new(
            options.max_memory_bytes,
            options.table_elements,
            (CORE_INSTANCES as usize, MEMORIES as usize, TABLES as usize),
        );
        let state = State::new(instance, link, limits, options.request);
        let mut store = Store::new(&loaded.engine, state);
        store.limiter(|state| &mut state.limits);
        store.set_hostcall_fuel(options.hostcall_bytes);
        store.set_max_component_handles(options.max_handles);
        let hooked = clock.clone();
        store.call_hook(move |context, hook| {
            match hook {
                CallHook::CallingWasm | CallHook::ReturningFromHost => hooked.resume(),
                CallHook::CallingHost | CallHook::ReturningFromWasm => hooked.pause(),
            }
            // A host call that reached a limit of its request does not give the guest control back
            if let (CallHook::ReturningFromHost, Some(limit)) = (
                hook,
                context
                    .data()
                    .request
                    .as_ref()
                    .and_then(|record| record.over),
            ) {
                wasmtime::bail!("{limit}");
            }
            Ok(())
        });
        let run_limit = options.run_limit;
        let timed = clock.clone();
        store.set_epoch_deadline(1);
        store.epoch_deadline_callback(move |mut context| {
            if timed.spent() > run_limit {
                if let Some(record) = context.data_mut().request.as_mut() {
                    record.over = Some("the running time limit was reached");
                }
                wasmtime::bail!("running time limit of {run_limit:?} exceeded");
            }
            // Give the thread to the other instances, and do not count the time they take
            let clock = timed.clone();
            Ok(UpdateDeadline::YieldCustom(
                1,
                Box::pin(async move {
                    clock.pause();
                    tokio::task::yield_now().await;
                    clock.resume();
                }),
            ))
        });
        if process::expired(deadline_ns) {
            return Err(NotCreated::Stale);
        }
        let plugin = loaded
            .pre
            .instantiate_async(&mut store)
            .await
            .map_err(failed)?;
        Ok(Instance {
            store,
            plugin,
            clock,
        })
    }

    pub fn state(&self) -> &State {
        self.store.data()
    }

    /// Runs one request and returns how it ended together with everything counted of it
    pub async fn call(
        &mut self,
        id: u64,
        invocation: &Invocation,
        deadline_ns: u64,
    ) -> (Outcome, Record) {
        self.store.data_mut().request = Some(Record::new(id, self.clock.clone()));
        self.store.set_epoch_deadline(1);
        let mut outcome = if process::expired(deadline_ns) {
            Outcome::failed(Why::Stale, json!(STALE_TEXT))
        } else {
            self.dispatch(invocation)
                .await
                .unwrap_or_else(|error| Outcome::trapped(&error))
        };
        let record = self
            .store
            .data_mut()
            .request
            .take()
            .expect("only this function takes the record of a request");
        match record.over {
            // The guest was stopped for it: the trap's own text says where
            Some(_) if outcome.why == Why::Trap => outcome.why = Why::Limit,
            Some(limit) => outcome = Outcome::failed(Why::Limit, json!(limit)),
            None => {}
        }
        (outcome, record)
    }

    async fn dispatch(&mut self, invocation: &Invocation) -> wasmtime::Result<Outcome> {
        let handler = self.plugin.handler();
        Ok(match invocation {
            Invocation::Init => unit(handler.call_init(&mut self.store).await?),
            Invocation::HandleRequest {
                endpoint,
                caller,
                params,
            } => {
                let answer = handler
                    .call_handle_request(&mut self.store, endpoint, caller.as_deref(), params)
                    .await?;
                match answer {
                    Ok(body) => Outcome::value(Some(json!(body))),
                    Err(Failure::Declared(code)) => Outcome::failed(
                        Why::Answer,
                        json!({ "tag": "declared", "val": cut(code, ERROR_TEXT_BYTES) }),
                    ),
                    Err(Failure::Internal(message)) => Outcome::failed(
                        Why::Answer,
                        json!({ "tag": "internal", "val": cut(message, ERROR_TEXT_BYTES) }),
                    ),
                }
            }
            Invocation::OnEvent { name, payload } => unit(
                handler
                    .call_on_event(&mut self.store, name, payload)
                    .await?,
            ),
            Invocation::OnTimer { name } => {
                unit(handler.call_on_timer(&mut self.store, name).await?)
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(max_memory_mib: usize) -> Options {
        Options {
            instances: 2,
            max_memory_bytes: max_memory_mib << 20,
            run_limit: Duration::from_secs(1),
            hostcall_bytes: 4 << 20,
            max_handles: 10_000,
            table_elements: 100_000,
            request: RequestLimits {
                log_lines: 100,
                log_text_bytes: 8 << 10,
                sent_bytes: 1 << 30,
                reply_bytes: 1 << 30,
                resources: 10_000,
                random_bytes: 1 << 20,
            },
        }
    }

    #[test]
    fn the_compatibility_value_does_not_depend_on_the_memory_limit() {
        let value = |mib| compatibility(&engine(&options(mib)).expect("an engine"));
        assert_eq!(value(32), value(128));
        assert_eq!(
            value(128),
            crate::describe::compatibility_value().expect("a value")
        );
    }

    #[test]
    fn support_for_running_requests_side_by_side_stays_off() {
        assert!(
            !engine(&options(128))
                .expect("an engine")
                .get_concurrency_support()
        );
    }

    fn invocation(function: &str, args: Value) -> Result<Invocation, String> {
        Invocation::new(function, args.as_array().expect("a list").clone())
    }

    #[test]
    fn a_call_the_plugin_has_takes_its_arguments() {
        let request = |caller: Option<&str>| {
            Ok(Invocation::HandleRequest {
                endpoint: "x/run".into(),
                caller: caller.map(str::to_string),
                params: "{}".into(),
            })
        };
        assert_eq!(invocation("init", json!([])), Ok(Invocation::Init));
        assert_eq!(
            invocation("handleRequest", json!(["x/run", null, "{}"])),
            request(None)
        );
        assert_eq!(
            invocation("handleRequest", json!(["x/run", "user-1", "{}", 1])),
            request(Some("user-1"))
        );
        assert_eq!(
            invocation("onEvent", json!(["e", "{}"])),
            Ok(Invocation::OnEvent {
                name: "e".into(),
                payload: "{}".into()
            })
        );
        assert_eq!(
            invocation("onTimer", json!(["t"])),
            Ok(Invocation::OnTimer { name: "t".into() })
        );
    }

    #[test]
    fn an_unknown_function_or_other_arguments_are_no_call() {
        for (function, args, reason) in [
            ("nope", json!([]), "unknown function nope"),
            (
                "handleRequest",
                json!([]),
                "argument 0 of handleRequest is missing",
            ),
            (
                "handleRequest",
                json!([1, null, "{}"]),
                "argument 0 of handleRequest is missing",
            ),
            (
                "handleRequest",
                json!(["x/run", null]),
                "argument 2 of handleRequest is missing",
            ),
            (
                "handleRequest",
                json!(["x/run", 7, "{}"]),
                "argument 1 of handleRequest is neither a string nor null",
            ),
            (
                "handleRequest",
                json!(["x/run", {"id": "u"}, "{}"]),
                "argument 1 of handleRequest is neither a string nor null",
            ),
            ("onEvent", json!(["e"]), "argument 1 of onEvent is missing"),
            ("onTimer", json!([5]), "argument 0 of onTimer is missing"),
        ] {
            assert_eq!(invocation(function, args), Err(reason.to_string()));
        }
    }

    #[test]
    fn a_limit_over_the_reservation_is_refused_by_the_engine() {
        assert!(engine(&options(129)).is_err());
    }
}
