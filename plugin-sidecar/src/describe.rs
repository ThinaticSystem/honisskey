//! `plugin-sidecar describe`: which interfaces this binary can run, without reading any plugin.
//! Node compares the answer with what it was built for before it gives the binary work.

use std::time::Duration;

use serde_json::{Value, json};

use crate::host::RequestLimits;
use crate::plugin::{self, MEMORY_RESERVATION, Options};

/// The version of the frames on the channel (`frames.md`)
pub const PROTOCOL: u32 = 1;
/// The interface definition itself, so that the digest is of exactly what the bindings were made from
const WIT: &str = include_str!("../../plugin-sources/wit/world.wit");
/// The world the bindings are generated for
const WORLD: &str = "backend-plugin";
const LOCK: &str = include_str!("../Cargo.lock");

/// `(package, version)` of the line `package name@version;`
fn package(wit: &str) -> Option<(&str, &str)> {
    wit.lines()
        .find_map(|line| line.strip_prefix("package ")?.strip_suffix(';'))?
        .split_once('@')
}

/// The version of `name` in a `Cargo.lock`
fn locked<'a>(lock: &'a str, name: &str) -> Option<&'a str> {
    let entry = format!("name = \"{name}\"\nversion = \"");
    let rest = &lock[lock.find(&entry)? + entry.len()..];
    rest.split_once('"').map(|(version, _)| version)
}

/// The compatibility value of the machine code; no limit given on the command line changes it
pub fn compatibility_value() -> anyhow::Result<String> {
    let options = Options {
        instances: 1,
        max_memory_bytes: MEMORY_RESERVATION,
        run_limit: Duration::ZERO,
        hostcall_bytes: 0,
        max_handles: 0,
        table_elements: 0,
        request: RequestLimits {
            log_lines: 0,
            log_text_bytes: 0,
            sent_bytes: 0,
            reply_bytes: 0,
            resources: 0,
            random_bytes: 0,
        },
    };
    let engine = plugin::engine(&options).map_err(|error| anyhow::anyhow!("{error:?}"))?;
    Ok(plugin::compatibility(&engine))
}

pub fn answer() -> anyhow::Result<Value> {
    use sha2::{Digest, Sha256};
    let (name, version) = package(WIT).ok_or_else(|| anyhow::anyhow!("no package line"))?;
    Ok(json!({
        "interfaces": [{
            "world": format!("{name}/{WORLD}"),
            "version": version,
            "witSha256": plugin::hex(&Sha256::digest(WIT.as_bytes())),
            "protocol": PROTOCOL,
            "compatibility": compatibility_value()?,
        }],
        "wasmtime": locked(LOCK, "wasmtime").ok_or_else(|| anyhow::anyhow!("no version"))?,
        "target": env!("SIDECAR_TARGET"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_definition_declares_the_world_and_the_package_version() {
        assert_eq!(package(WIT), Some(("honi:plugin-host", "0.2.0")));
        assert!(WIT.contains(&format!("world {WORLD} {{")));
    }

    #[test]
    fn the_engine_version_is_the_locked_one() {
        assert_eq!(locked(LOCK, "wasmtime"), Some("52.0.1"));
    }

    #[test]
    fn the_answer_lists_one_interface() {
        let answer = answer().expect("an answer");
        let interfaces = answer["interfaces"].as_array().expect("a list");
        assert_eq!(interfaces.len(), 1);
        assert_eq!(interfaces[0]["world"], "honi:plugin-host/backend-plugin");
        assert_eq!(interfaces[0]["protocol"], 1);
        assert_eq!(answer["wasmtime"], "52.0.1");
    }
}
