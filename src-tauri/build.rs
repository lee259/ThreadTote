fn main() {
    // Clap parsing and debug dispatch can exceed the Windows default stack.
    // Reserve virtual space only for the standalone CLI, including its tests.
    if std::env::var_os("CARGO_FEATURE_CLI").is_some()
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
    {
        let flag = if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            "/STACK:8388608"
        } else {
            "-Wl,--stack,8388608"
        };
        println!("cargo:rustc-link-arg-bin=threadtote={flag}");
    }
    #[cfg(feature = "desktop")]
    tauri_build::build();
}
