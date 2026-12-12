use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Updater, UpdaterExt};

#[derive(Default)]
pub struct Installation(Mutex<bool>);

impl Installation {
    // Serialize the start of a desktop sync with the installer's busy check.
    // After a successful installation no new transfer may start before relaunch.
    pub(crate) fn reserve_sync(&self, syncing: &AtomicBool) -> bool {
        let Ok(installed) = self.0.try_lock() else {
            return false;
        };
        !*installed && !syncing.swap(true, Ordering::SeqCst)
    }
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum UpdateStatus {
    Unsupported,
    Unconfigured,
    Current { current_version: String },
    Available { version: String },
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum UpdateProgress {
    Downloading {
        percent: Option<u64>,
        received: u64,
        total: Option<u64>,
    },
    Installing,
}

#[derive(Default)]
struct DownloadMeter {
    received: u64,
    last_percent: Option<Option<u64>>,
    last_sent: Option<std::time::Instant>,
}

impl DownloadMeter {
    fn record(
        &mut self,
        bytes: usize,
        total: Option<u64>,
        now: std::time::Instant,
    ) -> Option<UpdateProgress> {
        self.received = self.received.saturating_add(bytes as u64);
        let total = total.filter(|size| *size > 0);
        let percent = total.map(|size| {
            self.received
                .saturating_mul(100)
                .saturating_div(size)
                .min(100)
        });
        // Chunked responses may never have a percentage. Still send byte counts
        // during slow downloads without flooding the webview for every packet.
        if self.last_percent == Some(percent)
            && self
                .last_sent
                .is_some_and(|last| now.duration_since(last).as_millis() < 200)
        {
            return None;
        }
        self.last_percent = Some(percent);
        self.last_sent = Some(now);
        Some(UpdateProgress::Downloading {
            percent,
            received: self.received,
            total,
        })
    }
}

const SUPPORTED: bool = cfg!(any(
    all(target_os = "macos", target_arch = "aarch64"),
    all(target_os = "windows", target_arch = "x86_64"),
));

fn updater_is_configured(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey"))
        .and_then(serde_json::Value::as_str)
        .is_some_and(|key| !key.trim().is_empty())
}

fn updater(app: &AppHandle) -> Result<Updater, String> {
    if !SUPPORTED || !updater_is_configured(app) {
        return Err("In-app updates are not configured for this build.".into());
    }
    app.updater()
        .map_err(|error| format!("Could not check for updates. {error}"))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateStatus, String> {
    if !SUPPORTED {
        return Ok(UpdateStatus::Unsupported);
    }
    if !updater_is_configured(&app) {
        return Ok(UpdateStatus::Unconfigured);
    }
    let update = updater(&app)?
        .check()
        .await
        .map_err(|error| format!("Could not check for updates. {error}"))?;
    Ok(match update {
        Some(update) => UpdateStatus::Available {
            version: update.version,
        },
        None => UpdateStatus::Current {
            current_version: app.package_info().version.to_string(),
        },
    })
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    installation: State<'_, Installation>,
    tray: State<'_, crate::desktop_tray::TrayState>,
    version: String,
    progress: Channel<UpdateProgress>,
) -> Result<(), String> {
    let mut installed = installation
        .0
        .try_lock()
        .map_err(|_| "An update is already in progress.")?;
    if *installed {
        return Err("Restart ThreadTote to finish updating.".into());
    }

    if tray.syncing.load(Ordering::SeqCst) {
        return Err("Finish or cancel the current sync before updating.".into());
    }

    let update = updater(&app)?
        .check()
        .await
        .map_err(|error| format!("Could not check for updates. {error}"))?
        .filter(|update| update.version == version)
        .ok_or("This update is no longer available. Check again.")?;

    let mut meter = DownloadMeter::default();
    // On Windows, Tauri hands off to NSIS, which exits this process and
    // launches the updated app. macOS returns so the frontend can relaunch.
    update
        .download_and_install(
            |chunk_len, total| {
                if let Some(event) = meter.record(chunk_len, total, std::time::Instant::now()) {
                    let _ = progress.send(event);
                }
            },
            || {
                let _ = progress.send(UpdateProgress::Installing);
            },
        )
        .await
        .map_err(|error| format!("Could not install the update. {error}"))?;
    *installed = true;
    Ok(())
}

#[tauri::command]
pub async fn restart_after_update(
    app: AppHandle,
    installation: State<'_, Installation>,
) -> Result<(), String> {
    let installed = installation.0.lock().await;
    if !*installed {
        return Err("No update is ready to activate.".into());
    }

    #[cfg(target_os = "macos")]
    {
        let env = app.env();
        tauri::async_runtime::spawn_blocking(move || reopen_macos_app(&env))
            .await
            .map_err(|error| format!("Could not restart ThreadTote. {error}"))??;
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        drop(installed);
        app.restart()
    }
}

#[cfg(target_os = "macos")]
fn reopen_macos_app(env: &tauri::Env) -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{self, Command, Stdio};

    let binary = tauri::process::current_binary(env)
        .map_err(|error| format!("Could not restart ThreadTote. {error}"))?;
    let bundle = binary
        .ancestors()
        .nth(3)
        .filter(|path| {
            path.extension().is_some_and(|extension| extension == "app")
                && binary
                    .strip_prefix(path)
                    .is_ok_and(|relative| relative.starts_with("Contents/MacOS"))
        })
        .ok_or("Could not locate the updated ThreadTote app.")?;
    // Wait until the old instance releases the foreground before asking
    // LaunchServices to open the updated bundle.
    const RELAUNCH: &str = r#"
        attempts=0
        while kill -0 "$1" 2>/dev/null; do
            [ "$attempts" -lt 100 ] || exit 1
            attempts=$((attempts + 1))
            /bin/sleep 0.1
        done
        shift
        bundle=$1
        shift
        exec /usr/bin/open -n "$bundle" --args "$@"
    "#;
    Command::new("/bin/sh")
        .args(["-c", RELAUNCH, "threadtote-relaunch"])
        .arg(process::id().to_string())
        .arg(bundle)
        .args(env.args_os.iter().skip(1))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|error| format!("Could not restart ThreadTote. {error}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn reports_bytes_when_content_length_is_missing_or_zero() {
        let mut meter = DownloadMeter::default();
        let start = Instant::now();
        assert!(matches!(
            meter.record(100, None, start),
            Some(UpdateProgress::Downloading {
                received: 100,
                percent: None,
                total: None
            })
        ));
        assert!(meter.record(150, Some(0), start).is_none());
        let event = meter
            .record(250, None, start + Duration::from_millis(201))
            .unwrap();
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({
                "phase":"downloading", "received":500, "total":null, "percent":null
            })
        );
    }

    #[test]
    fn updates_block_new_transfers_until_restart_or_failure() {
        let install = Installation::default();
        let syncing = AtomicBool::new(false);
        let active = install.0.try_lock().unwrap();
        assert!(!install.reserve_sync(&syncing));
        drop(active);
        assert!(install.reserve_sync(&syncing));
        assert!(!install.reserve_sync(&syncing));
        syncing.store(false, Ordering::SeqCst);
        *install.0.try_lock().unwrap() = true;
        assert!(!install.reserve_sync(&syncing));
        assert!(!syncing.load(Ordering::SeqCst));
    }

    #[test]
    fn forwards_percent_changes_immediately() {
        let mut meter = DownloadMeter::default();
        let now = Instant::now();
        assert!(matches!(
            meter.record(450, Some(1000), now),
            Some(UpdateProgress::Downloading {
                percent: Some(45),
                ..
            })
        ));
        assert!(meter.record(1, Some(1000), now).is_none());
        assert!(matches!(
            meter.record(549, Some(1000), now),
            Some(UpdateProgress::Downloading {
                percent: Some(100),
                received: 1000,
                ..
            })
        ));
    }
}
