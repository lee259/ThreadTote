mod agents;
pub mod auto_sync;
pub mod handoff;
pub mod hooks;
pub mod migration;
#[cfg(feature = "cli")]
pub mod update;

/// Run a background tool without allocating a console for a Windows GUI caller.
pub fn background_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    let command = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = command;
        command.creation_flags(CREATE_NO_WINDOW);
        command
    }
    #[cfg(not(windows))]
    command
}

#[cfg(all(test, windows))]
#[test]
fn background_child_has_no_console() {
    const PROBE: &str = "THREADTOTE_TEST_CONSOLE_CHILD";
    if std::env::var_os(PROBE).is_some() {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetConsoleWindow() -> *mut std::ffi::c_void;
        }
        // SAFETY: This API takes no arguments and returns a borrowed window handle.
        assert!(unsafe { GetConsoleWindow() }.is_null());
        println!("console probe passed");
        return;
    }

    let output = background_command(std::env::current_exe().unwrap())
        .args(["--exact", "background_child_has_no_console", "--nocapture"])
        .env(PROBE, "1")
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    assert!(String::from_utf8_lossy(&output.stdout).contains("console probe passed"));
}
