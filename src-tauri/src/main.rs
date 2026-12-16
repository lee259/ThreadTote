#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop_menu;
mod desktop_tray;
mod desktop_update;

use migration::{PreviewCategory, Roots, Selection};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
#[cfg(target_os = "macos")]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State};
use threadtote_desktop::{auto_sync, hooks, migration};

#[derive(Default)]
struct PendingBundle(Mutex<Option<PathBuf>>);

#[derive(Default)]
struct ExportPreviewCancel(Mutex<Option<Arc<AtomicBool>>>);

#[derive(Default)]
pub(crate) struct AutoSyncCancel(Mutex<Option<(String, Arc<AtomicBool>)>>);

impl AutoSyncCancel {
    pub(crate) fn begin(&self, run_id: &str, tray: &desktop_tray::TrayState) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.0.lock() {
            // Quit can arrive between reserving a sync and registering this token.
            if tray.is_quitting() {
                token.store(true, Ordering::Relaxed);
            }
            *guard = Some((run_id.to_owned(), Arc::clone(&token)));
        }
        token
    }

    fn cancel(&self, run_id: Option<&str>) -> Result<(), String> {
        let guard = self.0.lock().map_err(|error| error.to_string())?;
        let Some((_, token)) = guard
            .as_ref()
            .filter(|(active_id, _)| run_id.is_none_or(|id| id == active_id))
        else {
            return Err("This sync task is no longer active.".into());
        };
        token.store(true, Ordering::Relaxed);
        Ok(())
    }

    pub(crate) fn end(&self, run_id: &str) {
        if let Ok(mut guard) = self.0.lock() {
            if guard
                .as_ref()
                .is_some_and(|(active_id, _)| active_id == run_id)
            {
                *guard = None;
            }
        }
    }
}

impl ExportPreviewCancel {
    fn begin(&self) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.0.lock() {
            if let Some(prev) = guard.replace(Arc::clone(&token)) {
                prev.store(true, Ordering::Relaxed);
            }
        }
        token
    }

    fn cancel(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(token) = guard.take() {
                token.store(true, Ordering::Relaxed);
            }
        }
    }
}

async fn work(
    task: impl FnOnce() -> migration::Result<Value> + Send + 'static,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || task().map_err(|error| error.to_string()))
        .await
        .map_err(|error| error.to_string())?
}

fn roots(app: &AppHandle) -> Result<Roots, String> {
    let path = app.path().home_dir().map_err(|error| error.to_string())?;
    Ok(Roots::new(&path))
}

#[tauri::command]
async fn inventory(app: AppHandle, agent: Option<migration::Agent>) -> Result<Value, String> {
    let roots = roots(&app)?;
    work(move || migration::inventory_for(roots, agent.unwrap_or_default())).await
}

#[tauri::command]
async fn preview_item(
    app: AppHandle,
    category: PreviewCategory,
    name: String,
    agent: Option<migration::Agent>,
    limit: Option<usize>,
) -> Result<Value, String> {
    let roots = roots(&app)?;
    work(move || {
        migration::preview_item_with_options(
            roots,
            agent.unwrap_or_default(),
            category,
            &name,
            migration::PreviewOptions { limit },
        )
    })
    .await
}

#[tauri::command]
async fn preview_export(
    app: AppHandle,
    cancel_state: State<'_, ExportPreviewCancel>,
    selection: Selection,
    recipient: Option<String>,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    let roots = roots(&app)?;
    let cancel = cancel_state.begin();
    let progress = progress.map(|id| id.channel_on(webview));
    work(move || {
        let mut emit = |event: migration::ExportPreviewProgress| {
            if let Some(channel) = &progress {
                let _ = channel.send(event);
            }
        };
        migration::preview_export_cancellable(
            roots,
            selection,
            recipient.as_deref(),
            &cancel,
            &mut emit,
        )
    })
    .await
}

#[tauri::command]
async fn save_export(
    app: AppHandle,
    selection: Selection,
    recipient: Option<String>,
    output: PathBuf,
    approved_plan: String,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    save_export_set(
        app,
        vec![selection],
        recipient,
        output,
        approved_plan,
        progress,
        webview,
    )
    .await
}

#[tauri::command]
async fn preview_export_set(
    app: AppHandle,
    cancel_state: State<'_, ExportPreviewCancel>,
    selections: Vec<Selection>,
    recipient: Option<String>,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    let roots = roots(&app)?;
    let cancel = cancel_state.begin();
    let progress = progress.map(|id| id.channel_on(webview));
    work(move || {
        let mut emit = |event: migration::ExportPreviewProgress| {
            if let Some(channel) = &progress {
                let _ = channel.send(event);
            }
        };
        migration::preview_export_set_cancellable(
            roots,
            selections,
            recipient.as_deref(),
            &cancel,
            &mut emit,
        )
    })
    .await
}

#[tauri::command]
fn cancel_export_preview(cancel_state: State<'_, ExportPreviewCancel>) {
    cancel_state.cancel();
}

#[tauri::command]
async fn save_export_set(
    app: AppHandle,
    selections: Vec<Selection>,
    recipient: Option<String>,
    output: PathBuf,
    approved_plan: String,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    let roots = roots(&app)?;
    let progress = progress.map(|id| id.channel_on(webview));
    work(move || {
        migration::export_set_with_progress(
            roots,
            selections,
            recipient.as_deref(),
            output,
            &approved_plan,
            &mut |event| {
                if let Some(channel) = &progress {
                    let _ = channel.send(event);
                }
            },
        )
    })
    .await
}

#[tauri::command]
async fn generate_key(identity: PathBuf) -> Result<Value, String> {
    work(move || migration::generate_key(identity)).await
}

#[tauri::command]
async fn bundle_encrypted(bundle: PathBuf) -> Result<Value, String> {
    work(move || migration::bundle_encrypted(bundle).map(Value::Bool)).await
}

#[tauri::command]
async fn verify_restored_sessions(
    dest: PathBuf,
    codex_bin: Option<PathBuf>,
) -> Result<Value, String> {
    work(move || migration::verify_restored_sessions(dest, local_codex(codex_bin))).await
}

#[tauri::command]
async fn verify_restored_memories(
    dest: PathBuf,
    codex_bin: Option<PathBuf>,
) -> Result<Value, String> {
    work(move || migration::verify_restored_memories(dest, local_codex(codex_bin))).await
}

fn local_codex(codex_bin: Option<PathBuf>) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let codex_bin = codex_bin.or_else(|| {
        let bundled = PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex");
        bundled.is_file().then_some(bundled)
    });
    codex_bin
}

#[tauri::command]
async fn check_reconnection(dest: PathBuf) -> Result<Value, String> {
    work(move || migration::check_reconnection(dest)).await
}

#[tauri::command]
async fn restore_history(dest: PathBuf) -> Result<Value, String> {
    work(move || migration::restore_history(dest)).await
}

#[tauri::command]
async fn rollback_sync(
    dest: PathBuf,
    operation: String,
    approved_plan: Option<String>,
) -> Result<Value, String> {
    work(move || migration::rollback_sync(dest, &operation, approved_plan.as_deref())).await
}

#[tauri::command]
async fn sync_sessions(
    bundle: PathBuf,
    identity: Option<PathBuf>,
    dest: PathBuf,
    approved_plan: Option<String>,
    codex_bin: Option<PathBuf>,
    options: Option<migration::SyncOptions>,
) -> Result<Value, String> {
    work(move || {
        migration::sync_with_options(
            bundle,
            identity,
            dest,
            approved_plan.as_deref(),
            local_codex(codex_bin),
            options.unwrap_or_default(),
        )
    })
    .await
}

#[tauri::command]
async fn restore(
    bundle: PathBuf,
    identity: Option<PathBuf>,
    dest: PathBuf,
    approved_plan: Option<String>,
    relinks: Option<std::collections::BTreeMap<String, PathBuf>>,
    existing_project: Option<PathBuf>,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    let progress = progress.map(|id| id.channel_on(webview));
    work(move || {
        migration::restore_with_progress(
            bundle,
            identity,
            dest,
            approved_plan.as_deref(),
            relinks.unwrap_or_default(),
            existing_project,
            |event| {
                if let Some(channel) = &progress {
                    let _ = channel.send(event);
                }
            },
        )
    })
    .await
}

#[tauri::command]
async fn load_restore_report(dest: PathBuf) -> Result<Value, String> {
    work(move || migration::load_restore_report(&dest)).await
}

#[tauri::command]
async fn manage_configuration(
    dest: PathBuf,
    action: migration::ConfigurationAction,
    approved_plan: Option<String>,
) -> Result<Value, String> {
    work(move || migration::manage_configuration(dest, action, approved_plan.as_deref())).await
}

#[tauri::command]
async fn open_restored_project(dest: PathBuf, index: Option<usize>) -> Result<Value, String> {
    work(move || {
        let project = migration::restored_project_directory(&dest, index.unwrap_or(0))?;
        #[cfg(target_os = "macos")]
        let opener = "/usr/bin/open";
        #[cfg(target_os = "windows")]
        let opener = "explorer.exe";
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let opener = "xdg-open";
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new(opener).arg(&project).spawn()?;
        }
        #[cfg(not(target_os = "windows"))]
        if !std::process::Command::new(opener)
            .arg(&project)
            .status()?
            .success()
        {
            return Err("Could not open the restored Git project".into());
        }
        Ok(Value::Null)
    })
    .await
}

#[tauri::command]
fn take_opened_bundle(pending: State<'_, PendingBundle>) -> Option<PathBuf> {
    pending.0.lock().ok()?.take()
}

#[tauri::command]
async fn get_hooks_config(app: AppHandle) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let path = hooks::config_path(&home);
    let config = hooks::load_config(&path)?;
    Ok(serde_json::json!({ "config_path": path, "hooks": config.hooks }))
}

#[tauri::command]
async fn save_hooks_config(app: AppHandle, config: hooks::HooksConfig) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let path = hooks::config_path(&home);
    hooks::save_config(&path, &config)?;
    Ok(serde_json::json!({ "config_path": path, "hooks": config.hooks }))
}

#[tauri::command]
async fn test_hook(app: AppHandle, id: String) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let path = hooks::config_path(&home);
    tauri::async_runtime::spawn_blocking(move || hooks::test_hook(&path, &id))
        .await
        .map_err(|error| error.to_string())?
        .and_then(|record| serde_json::to_value(record).map_err(|error| error.to_string()))
}

#[tauri::command]
async fn get_hook_logs(app: AppHandle, limit: Option<usize>) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let path = hooks::config_path(&home);
    let runs = hooks::recent_runs(&path, limit.unwrap_or(20))?;
    Ok(serde_json::json!({ "log_path": hooks::log_path(&path), "runs": runs }))
}

#[tauri::command]
async fn get_auto_sync_config(app: AppHandle) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let config = auto_sync::load_config(&home)?;
    Ok(serde_json::json!({
        "config_path": auto_sync::config_path(&home),
        "config": config,
        "icloud_folder": auto_sync::detect_icloud_sync_folder(&home),
    }))
}

#[tauri::command]
async fn save_auto_sync_config(
    app: AppHandle,
    config: auto_sync::AutoSyncConfig,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    auto_sync::save_config(&home, &config)?;
    let saved = auto_sync::load_config(&home)?;
    desktop_tray::refresh_tray_menu(&app);
    Ok(serde_json::json!({
        "config_path": auto_sync::config_path(&home),
        "config": saved,
    }))
}

#[tauri::command]
fn cancel_auto_sync(
    cancel_state: State<'_, AutoSyncCancel>,
    run_id: Option<String>,
) -> Result<(), String> {
    cancel_state.cancel(run_id.as_deref())
}

#[tauri::command]
async fn push_selection_to_remote(
    app: AppHandle,
    cancel_state: State<'_, AutoSyncCancel>,
    selections: Vec<Selection>,
    run_id: Option<String>,
) -> Result<Value, String> {
    let Some(guard) = desktop_tray::try_acquire_sync_guard(&app, "export", run_id) else {
        return Err("Another ThreadTote sync is already running for this destination.".into());
    };
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let roots = Roots::new(&home);
    let cancel = cancel_state.begin(guard.run_id(), &app.state::<desktop_tray::TrayState>());
    let events = guard.events();
    let progress = events.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let config = auto_sync::load_config(&home)?;
        auto_sync::push_selection_with_controls(
            &home,
            roots,
            &config,
            &selections,
            &cancel,
            &mut |update| progress.emit(update),
        )
    })
    .await
    .map_err(|error| error.to_string())
    .and_then(|result| result);
    events.finish(&result);
    match &result {
        Ok(report) => app
            .state::<desktop_tray::TrayState>()
            .set_last_error(report.recording_error.clone()),
        Err(error) if error == "Sync cancelled." => {}
        Err(error) => app
            .state::<desktop_tray::TrayState>()
            .set_last_error(Some(error.clone())),
    }
    desktop_tray::refresh_tray_menu(&app);
    result.and_then(|report| serde_json::to_value(report).map_err(|error| error.to_string()))
}

#[tauri::command]
async fn run_auto_sync(
    app: AppHandle,
    cancel_state: State<'_, AutoSyncCancel>,
    direction: Option<auto_sync::SyncDirection>,
    approved_plan: Option<String>,
    run_id: Option<String>,
) -> Result<Value, String> {
    execute_auto_sync(app, cancel_state, direction, approved_plan, run_id, false).await
}

#[tauri::command]
async fn run_workbench_sync(
    app: AppHandle,
    cancel_state: State<'_, AutoSyncCancel>,
    approved_removals: Option<String>,
    run_id: String,
) -> Result<Value, String> {
    execute_auto_sync(
        app,
        cancel_state,
        None,
        approved_removals,
        Some(run_id),
        true,
    )
    .await
}

async fn execute_auto_sync(
    app: AppHandle,
    cancel_state: State<'_, AutoSyncCancel>,
    direction: Option<auto_sync::SyncDirection>,
    approved_plan: Option<String>,
    run_id: Option<String>,
    review_removals: bool,
) -> Result<Value, String> {
    let Some(guard) = desktop_tray::try_acquire_sync_guard(&app, "manual", run_id) else {
        return Err("Another ThreadTote sync is already running for this destination.".into());
    };
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let roots = Roots::new(&home);
    let dir = direction.unwrap_or(auto_sync::SyncDirection::Both);
    let cancel = cancel_state.begin(guard.run_id(), &app.state::<desktop_tray::TrayState>());
    let events = guard.events();
    let progress = events.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let config = auto_sync::load_config(&home)?;
        if review_removals {
            return auto_sync::run_workbench_sync(
                &home,
                roots,
                &config,
                approved_plan.as_deref(),
                &cancel,
                &mut |update| progress.emit(update),
            );
        }
        auto_sync::run_auto_sync_with_plan(
            &home,
            roots,
            &config,
            dir,
            approved_plan.as_deref(),
            &cancel,
            &mut |update| progress.emit(update),
        )
    })
    .await
    .map_err(|error| error.to_string())
    .and_then(|result| result);
    events.finish(&result);
    match &result {
        Ok(report) => app
            .state::<desktop_tray::TrayState>()
            .set_last_error(report.recording_error.clone()),
        Err(error) if error == "Sync cancelled." => {}
        Err(error) => app
            .state::<desktop_tray::TrayState>()
            .set_last_error(Some(error.clone())),
    }
    desktop_tray::refresh_tray_menu(&app);
    result.and_then(|report| serde_json::to_value(report).map_err(|error| error.to_string()))
}

#[tauri::command]
async fn install_claude_sync_hook(
    app: AppHandle,
    bin: Option<String>,
    event: Option<String>,
    command: Option<String>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let claude_home = Roots::new(&home).claude_home().to_path_buf();
    let bin = bin.unwrap_or_else(|| "threadtote".into());
    let settings = auto_sync::install_claude_stop_hook(
        &claude_home,
        &bin,
        event.as_deref(),
        command.as_deref(),
    )?;
    Ok(serde_json::json!({ "settings_path": settings, "installed": true }))
}

#[tauri::command]
async fn install_codex_sync_hook(
    app: AppHandle,
    bin: Option<String>,
    event: Option<String>,
    command: Option<String>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let codex_home = Roots::new(&home).codex_home().to_path_buf();
    let bin = bin.unwrap_or_else(|| "threadtote".into());
    let hooks_path = auto_sync::install_codex_stop_hook(
        &codex_home,
        &bin,
        event.as_deref(),
        command.as_deref(),
    )?;
    Ok(serde_json::json!({ "settings_path": hooks_path, "installed": true }))
}

#[tauri::command]
async fn test_auto_sync_connection(
    app: AppHandle,
    config: Option<auto_sync::AutoSyncConfig>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = match config {
            Some(c) => c,
            None => auto_sync::load_config(&home)?,
        };
        let result = auto_sync::test_connection(&home, &cfg)?;
        serde_json::to_value(result).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_auto_sync_history(app: AppHandle, limit: Option<usize>) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let history = auto_sync::load_history(&home, limit.unwrap_or(20));
    let pending_conflicts = auto_sync::pending_conflicts(&home)?;
    Ok(serde_json::json!({
        "history": history,
        "pending_conflicts": pending_conflicts,
    }))
}

#[tauri::command]
async fn preview_auto_sync_conflict(
    app: AppHandle,
    conflict: auto_sync::SyncConflict,
) -> Result<auto_sync::ConflictPreview, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let guard = desktop_tray::try_acquire_sync_guard(&app, "manual", None)
        .ok_or("Another ThreadTote sync is already running for this destination.")?;
    let cancel = app
        .state::<AutoSyncCancel>()
        .begin(guard.run_id(), &app.state::<desktop_tray::TrayState>());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let config = auto_sync::load_config(&home)?;
        auto_sync::preview_conflict(&home, Roots::new(&home), &config, &conflict, &cancel)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn resolve_auto_sync_conflict(
    app: AppHandle,
    conflicts: Vec<auto_sync::SyncConflict>,
    resolution: auto_sync::ConflictResolution,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let guard = desktop_tray::try_acquire_sync_guard(&app, "manual", None)
        .ok_or("Another ThreadTote sync is already running for this destination.")?;
    let cancel = app
        .state::<AutoSyncCancel>()
        .begin(guard.run_id(), &app.state::<desktop_tray::TrayState>());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let config = auto_sync::load_config(&home)?;
        let result = auto_sync::resolve_pending_conflicts(
            &home,
            Roots::new(&home),
            &config,
            &conflicts,
            resolution,
            &cancel,
        )?;
        serde_json::to_value(result).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_auto_sync_status(
    app: AppHandle,
    preview: Option<bool>,
    removals_only: Option<bool>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let roots = Roots::new(&home);
    tauri::async_runtime::spawn_blocking(move || {
        let config = auto_sync::load_config(&home)?;
        let snapshot = if removals_only.unwrap_or(false) {
            auto_sync::preview_sync_removals(roots, &config)?
        } else if preview.unwrap_or(false) {
            auto_sync::preview_auto_sync(&home, roots, &config)?
        } else {
            auto_sync::inspect_auto_sync_status(&home, roots, &config)?
        };
        let mut value = serde_json::to_value(snapshot).map_err(|error| error.to_string())?;
        if !preview.unwrap_or(false) && !removals_only.unwrap_or(false) {
            value["can_repair_cache"] = auto_sync::can_repair_git_cache(&home, &config).into();
        }
        Ok(value)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn compact_sync_history(
    app: AppHandle,
    request: auto_sync::compact::Request,
    expected_transport: auto_sync::SyncTransport,
    run_id: String,
    progress: tauri::ipc::Channel<auto_sync::AutoSyncProgress>,
) -> Result<auto_sync::compact::Report, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let guard = desktop_tray::try_acquire_sync_guard(&app, "manual", Some(run_id))
        .ok_or("Another ThreadTote sync is already running for this destination.")?;
    let cancel = app
        .state::<AutoSyncCancel>()
        .begin(guard.run_id(), &app.state::<desktop_tray::TrayState>());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let config = auto_sync::load_config(&home)?;
        if config.transport != expected_transport {
            return Err("The sync branch changed. Prepare a new history backup.".into());
        }
        auto_sync::compact::execute(&home, &config, request, &cancel, |event| {
            let _ = progress.send(event);
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn sync_cleanup(
    app: AppHandle,
    request: auto_sync::dedup::Request,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<Value, String> {
    let progress = progress.map(|id| id.channel_on(webview));
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        auto_sync::dedup::execute_with_progress(
            &home,
            &auto_sync::load_config(&home)?,
            request,
            |done, total| {
                if let Some(channel) = &progress {
                    let _ = channel.send((done, total));
                }
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn restore_projects(
    app: AppHandle,
    request: auto_sync::workspaces::batch::Batch,
    progress: tauri::ipc::Channel<usize>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let guard = desktop_tray::try_acquire_sync_guard(&app, "manual", None)
        .ok_or("Another ThreadTote sync is already running for this destination.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        auto_sync::workspaces::batch::execute(
            &home,
            &auto_sync::load_config(&home)?,
            request,
            |n| {
                let _ = progress.send(n);
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sync_workspaces(
    app: AppHandle,
    request: auto_sync::workspaces::Request,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        auto_sync::workspaces::execute(
            &home,
            &Roots::new(&home),
            &auto_sync::load_config(&home)?,
            request,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_incoming_sync(
    app: AppHandle,
    after_sync: Option<bool>,
) -> Result<auto_sync::IncomingStatus, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let inspect = if after_sync == Some(true) {
            auto_sync::inspect_after_sync
        } else {
            auto_sync::inspect_overview
        };
        inspect(&home, &Roots::new(&home), &auto_sync::load_config(&home)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn repair_git_cache(
    app: AppHandle,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<PathBuf, String> {
    let progress = progress.map(|id| id.channel_on(webview));
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        auto_sync::repair_git_cache_with_progress(
            &home,
            &auto_sync::load_config(&home)?,
            |update| {
                if let Some(channel) = &progress {
                    let _ = channel.send(update);
                }
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_auto_sync_scheduler(app: AppHandle) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let status = auto_sync::scheduler_status(&home);
    serde_json::to_value(status).map_err(|error| error.to_string())
}

#[tauri::command]
async fn install_auto_sync_scheduler(
    app: AppHandle,
    config: Option<auto_sync::AutoSyncConfig>,
) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = match config {
            Some(c) => c,
            None => auto_sync::load_config(&home)?,
        };
        let status = auto_sync::install_scheduler(&home, &cfg, None)?;
        serde_json::to_value(status).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn uninstall_auto_sync_scheduler(app: AppHandle) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let status = auto_sync::uninstall_scheduler(&home)?;
        serde_json::to_value(status).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn get_autostart_status(app: AppHandle) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let status = auto_sync::autostart_status(&home);
    serde_json::to_value(status).map_err(|error| error.to_string())
}

#[tauri::command]
async fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<Value, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let status = auto_sync::set_autostart(&home, &exe, enabled)?;
        serde_json::to_value(status).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| desktop_menu::build_menu(app, desktop_menu::default_zh()))
        .on_menu_event(desktop_menu::handle_menu_event);
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(desktop_update::Installation::default())
        .manage(desktop_update::UpdateCache::default())
        .manage(desktop_tray::TrayState::default())
        .manage(PendingBundle::default())
        .manage(ExportPreviewCancel::default())
        .manage(AutoSyncCancel::default())
        .setup(|app| {
            let handle = app.handle();
            let _ = desktop_tray::setup_tray(handle);
            if desktop_tray::started_in_background() {
                desktop_tray::hide_main_window(handle);
            }
            desktop_tray::spawn_background_sync_loop(handle.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if !app.state::<desktop_tray::TrayState>().is_quitting()
                    && desktop_tray::should_keep_running_in_background(app)
                {
                    api.prevent_close();
                    desktop_tray::hide_main_window(app);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            inventory,
            preview_item,
            preview_export,
            save_export,
            preview_export_set,
            cancel_export_preview,
            save_export_set,
            generate_key,
            bundle_encrypted,
            verify_restored_sessions,
            verify_restored_memories,
            sync_sessions,
            check_reconnection,
            restore_history,
            rollback_sync,
            open_restored_project,
            manage_configuration,
            load_restore_report,
            desktop_menu::sync_menu_language,
            desktop_menu::open_external_url,
            desktop_update::check_update,
            desktop_update::install_update,
            desktop_update::restart_after_update,
            take_opened_bundle,
            get_hooks_config,
            save_hooks_config,
            test_hook,
            get_hook_logs,
            get_auto_sync_config,
            save_auto_sync_config,
            get_auto_sync_status,
            get_incoming_sync,
            sync_cleanup,
            compact_sync_history,
            restore_projects,
            sync_workspaces,
            repair_git_cache,
            run_auto_sync,
            run_workbench_sync,
            push_selection_to_remote,
            cancel_auto_sync,
            install_claude_sync_hook,
            install_codex_sync_hook,
            test_auto_sync_connection,
            get_auto_sync_history,
            preview_auto_sync_conflict,
            resolve_auto_sync_conflict,
            get_auto_sync_scheduler,
            install_auto_sync_scheduler,
            uninstall_auto_sync_scheduler,
            get_autostart_status,
            set_autostart_enabled,
            restore
        ])
        .build(tauri::generate_context!())
        .expect("Could not start ThreadTote");
    app.run(|_app, _event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = &_event {
            let tray = _app.state::<desktop_tray::TrayState>();
            tray.mark_quitting();
            if tray.syncing.load(Ordering::SeqCst) {
                // Keep the event loop alive while Git handles TERM. SyncGuard
                // requests exit again after the worker and its locks are gone.
                api.prevent_exit();
                let _ = _app.state::<AutoSyncCancel>().cancel(None);
            }
        }
        #[cfg(target_os = "macos")]
        match _event {
            tauri::RunEvent::Reopen { .. } => {
                desktop_tray::show_main_window(_app);
            }
            tauri::RunEvent::Opened { urls } => {
                let Some(path) = urls
                    .iter()
                    .rev()
                    .find_map(threadtote_desktop::handoff::bundle_path)
                else {
                    return;
                };
                let pending = _app.state::<PendingBundle>();
                if let Ok(mut bundle) = pending.0.lock() {
                    bundle.replace(path);
                }
                let _ = _app.emit_to("main", "bundle-opened", ());
                desktop_tray::show_main_window(_app);
            }
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quitting_cancels_transfers_on_either_side_of_token_registration() {
        let tray = desktop_tray::TrayState::default();
        let state = AutoSyncCancel::default();
        let active = state.begin("active", &tray);
        assert!(!active.load(Ordering::Relaxed));
        tray.mark_quitting();
        state.cancel(None).unwrap();
        assert!(active.load(Ordering::Relaxed));
        state.end("active");
        assert!(state.begin("late", &tray).load(Ordering::Relaxed));
    }
}
