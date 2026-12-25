//! The engine, the component and the linker, and one instance of the plugin in a store of its own.
//! The engine allows only what the plugins built today need, and sizes its pools from the number of
//! instances and the limit of one instance.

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
use crate::host::{Limits, Request, State, cut};
use crate::link::Link;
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
const TABLE_ELEMENTS: usize = 100_000;
/// Component-model handles one store may have live
const MAX_HANDLES: usize = 10_000;
/// Longest error text of a trap or of the plugin itself passed back
const ERROR_TEXT_BYTES: usize = 4 << 10;
/// Largest saved machine code that is read
const MAX_CWASM_BYTES: u64 = 256 << 20;

#[derive(Clone)]
pub struct Options {
    pub instances: u32,
    pub max_memory_bytes: usize,
    pub run_limit: Duration,
    pub hostcall_bytes: usize,
    pub local_kv: bool,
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
        .table_elements(TABLE_ELEMENTS)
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
        .memory_reservation(options.max_memory_bytes as u64)
        .memory_reservation_for_growth(0)
        .allocation_strategy(InstanceAllocationStrategy::Pooling(pool));
    Engine::new(&config)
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

fn hex(bytes: &[u8]) -> String {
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
}

/// How a call of an export ended. `trap` means the instance cannot be used again.
pub struct Outcome {
    pub ok: bool,
    pub trap: bool,
    /// `None` for a function that returns nothing
    pub value: Option<Value>,
}

impl Outcome {
    fn value(value: Option<Value>) -> Self {
        Outcome {
            ok: true,
            trap: false,
            value,
        }
    }

    fn error(value: Value) -> Self {
        Outcome {
            ok: false,
            trap: false,
            value: Some(value),
        }
    }

    fn trapped(error: &wasmtime::Error) -> Self {
        Outcome {
            ok: false,
            trap: true,
            value: Some(json!(cut(format!("{error:?}"), ERROR_TEXT_BYTES))),
        }
    }
}

fn unit(result: Result<(), String>) -> Outcome {
    match result {
        Ok(()) => Outcome::value(None),
        Err(message) => Outcome::error(json!(cut(message, ERROR_TEXT_BYTES))),
    }
}

impl Instance {
    pub async fn new(
        loaded: &Loaded,
        instance: u64,
        link: Link,
        options: &Options,
    ) -> wasmtime::Result<Self> {
        let clock = RunClock::default();
        let limits = Limits::new(
            options.max_memory_bytes,
            TABLE_ELEMENTS,
            (
                CORE_INSTANCES as usize,
                MEMORIES as usize,
                TABLES as usize,
            ),
        );
        let state = State::new(instance, link, clock.clone(), limits, options.local_kv);
        let mut store = Store::new(&loaded.engine, state);
        store.limiter(|state| &mut state.limits);
        store.set_hostcall_fuel(options.hostcall_bytes);
        store.set_max_component_handles(MAX_HANDLES);
        let hooked = clock.clone();
        store.call_hook(move |_, hook| {
            match hook {
                CallHook::CallingWasm | CallHook::ReturningFromHost => hooked.resume(),
                CallHook::CallingHost | CallHook::ReturningFromWasm => hooked.pause(),
            }
            Ok(())
        });
        let run_limit = options.run_limit;
        store.set_epoch_deadline(1);
        store.epoch_deadline_callback(move |_| {
            if clock.spent() > run_limit {
                wasmtime::bail!("running time limit of {run_limit:?} exceeded");
            }
            // Give the thread to the other instances, and do not count the time they take
            let clock = clock.clone();
            Ok(UpdateDeadline::YieldCustom(
                1,
                Box::pin(async move {
                    clock.pause();
                    tokio::task::yield_now().await;
                    clock.resume();
                }),
            ))
        });
        let plugin = loaded.pre.instantiate_async(&mut store).await?;
        Ok(Instance { store, plugin })
    }

    pub fn state(&self) -> &State {
        self.store.data()
    }

    pub async fn call(&mut self, request: Request, function: &str, args: &[Value]) -> Outcome {
        let data = self.store.data_mut();
        data.request = request;
        data.host_calls = 0;
        data.logged = 0;
        data.dropped_logs = 0;
        data.clock.reset();
        self.store.set_epoch_deadline(1);
        self.dispatch(function, args)
            .await
            .unwrap_or_else(|error| Outcome::trapped(&error))
    }

    async fn dispatch(&mut self, function: &str, args: &[Value]) -> wasmtime::Result<Outcome> {
        let text = |i: usize| args.get(i).and_then(Value::as_str);
        let required = |i: usize| {
            text(i).ok_or_else(|| wasmtime::format_err!("argument {i} of {function} is missing"))
        };
        let handler = self.plugin.handler();
        Ok(match function {
            "init" => unit(handler.call_init(&mut self.store).await?),
            "handleRequest" => {
                let answer = handler
                    .call_handle_request(&mut self.store, required(0)?, text(1), required(2)?)
                    .await?;
                match answer {
                    Ok(body) => Outcome::value(Some(json!(body))),
                    Err(Failure::Declared(code)) => Outcome::error(
                        json!({ "tag": "declared", "val": cut(code, ERROR_TEXT_BYTES) }),
                    ),
                    Err(Failure::Internal(message)) => Outcome::error(
                        json!({ "tag": "internal", "val": cut(message, ERROR_TEXT_BYTES) }),
                    ),
                }
            }
            "onEvent" => unit(
                handler
                    .call_on_event(&mut self.store, required(0)?, required(1)?)
                    .await?,
            ),
            "onTimer" => unit(handler.call_on_timer(&mut self.store, required(0)?).await?),
            _ => wasmtime::bail!("unknown function {function}"),
        })
    }
}
