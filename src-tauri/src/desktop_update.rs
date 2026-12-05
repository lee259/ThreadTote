use serde::Serialize;
use tauri::{async_runtime::Mutex, ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Updater, UpdaterExt};

#[derive(Default)]
pub struct Installation(Mutex<bool>);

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
    Downloading { percent: Option<u64> },
    Installing,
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

    let update = updater(&app)?
        .check()
        .await
        .map_err(|error| format!("Could not check for updates. {error}"))?
        .filter(|update| update.version == version)
        .ok_or("This update is no longer available. Check again.")?;

    let mut received = 0u64;
    let mut last_percent = None;
    // On Windows, Tauri hands off to NSIS, which exits this process and
    // launches the updated app. macOS returns so the frontend can relaunch.
    update
        .download_and_install(
            |chunk_len, total| {
                received = received.saturating_add(chunk_len as u64);
                let percent = total
                    .filter(|total| *total != 0)
                    .map(|total| received.saturating_mul(100).saturating_div(total).min(100));
                if last_percent != Some(percent) {
                    let _ = progress.send(UpdateProgress::Downloading { percent });
                    last_percent = Some(percent);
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
    if !*installation.0.lock().await {
        return Err("No update is ready to activate.".into());
    }
    app.restart()
}
