fn main() {
    // `describe` names the machine the binary was made for; only cargo knows the whole triple
    println!("cargo::rerun-if-changed=build.rs");
    println!(
        "cargo::rustc-env=SIDECAR_TARGET={}",
        std::env::var("TARGET").expect("cargo sets TARGET for build scripts")
    );
}
