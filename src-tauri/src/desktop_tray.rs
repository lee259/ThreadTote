use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use threadtote_desktop::auto_sync::{
    self, AutoSyncConfig, SyncDirection, SyncSchedule, SyncTransport, SyncTrigger,
};
use threadtote_desktop::migration::Roots;

const TRAY_ID: &str = "threadtote-tray";
const MENU_STATUS_PRIMARY: &str = "tray-status-primary";
const MENU_STATUS_TARGET: &str = "tray-status-target";
const MENU_STATUS_LAST: &str = "tray-status-last";
const MENU_SYNC_NOW: &str = "tray-sync-now";
const MENU_TOGGLE_ENABLED: &str = "tray-toggle-enabled";
const MENU_AUTO_SYNC_SETTINGS: &str = "tray-auto-sync-settings";
const MENU_OPEN: &str = "tray-open";
const MENU_CHECK_UPDATE: &str = "tray-check-update";
const MENU_QUIT: &str = "tray-quit";

#[cfg(target_os = "macos")]
const TRAY_TEMPLATE_PNG: &[u8] = include_bytes!("../icons/tray-template.png");

pub struct TrayState {
    pub quitting: AtomicBool,
    pub syncing: Arc<AtomicBool>,
    pub zh: AtomicBool,
    pub last_error: Mutex<Option<String>>,
}

impl Default for TrayState {
    fn default() -> Self {
        Self {
            quitting: AtomicBool::new(false),
            syncing: Arc::new(AtomicBool::new(false)),
            zh: AtomicBool::new(crate::desktop_menu::default_zh()),
            last_error: Mutex::new(None),
        }
    }
}

impl TrayState {
    pub fn is_quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }

    pub fn mark_quitting(&self) {
        self.quitting.store(true, Ordering::SeqCst);
    }

    pub fn is_zh(&self) -> bool {
        self.zh.load(Ordering::Relaxed)
    }

    pub fn set_zh(&self, zh: bool) {
        self.zh.store(zh, Ordering::Relaxed);
    }

    pub fn set_last_error(&self, error: Option<String>) {
        if let Ok(mut guard) = self.last_error.lock() {
            *guard = error;
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|guard| guard.clone())
    }
}

pub fn show_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
}

pub fn should_keep_running_in_background(app: &AppHandle) -> bool {
    app.path()
        .home_dir()
        .ok()
        .and_then(|home| auto_sync::load_config(&home).ok())
        .map(|cfg| cfg.keep_running_in_background)
        .unwrap_or(true)
}

pub fn started_in_background() -> bool {
    std::env::args().any(|arg| arg == "--background")
}

fn schedule_summary(config: &AutoSyncConfig, zh: bool) -> String {
    let schedule = config.schedule.clone().unwrap_or(SyncSchedule::Interval {
        minutes: config.interval_minutes.max(1),
    });
    match schedule {
        SyncSchedule::Interval { minutes } => {
            if zh {
                format!("每 {minutes} 分钟")
            } else {
                format!("every {minutes}m")
            }
        }
        SyncSchedule::Hourly { minute } => {
            if zh {
                format!("每小时 :{minute:02}")
            } else {
                format!("hourly at :{minute:02}")
            }
        }
        SyncSchedule::Daily { hour, minute } => {
            if zh {
                format!("每天 {hour:02}:{minute:02}")
            } else {
                format!("daily {hour:02}:{minute:02}")
            }
        }
        SyncSchedule::Weekly { hour, minute, .. } => {
            if zh {
                format!("每周 {hour:02}:{minute:02}")
            } else {
                format!("weekly {hour:02}:{minute:02}")
            }
        }
    }
}

fn compact_target(config: &AutoSyncConfig, zh: bool) -> Option<String> {
    match &config.transport {
        SyncTransport::Git { repo_url, .. } => {
            let trimmed = repo_url.trim();
            if trimmed.is_empty() {
                return None;
            }
            let short = trimmed
                .rsplit(['/', ':'])
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or(trimmed);
            Some(if zh {
                format!("同步目标：Git · {short}")
            } else {
                format!("Target: Git · {short}")
            })
        }
        SyncTransport::Folder { path } => {
            if path.as_os_str().is_empty() {
                return None;
            }
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| path.to_string_lossy().into_owned());
            Some(if zh {
                format!("同步目标：文件夹 · {name}")
            } else {
                format!("Target: Folder · {name}")
            })
        }
    }
}

fn relative_time(timestamp: u64, zh: bool) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let diff = now.saturating_sub(timestamp);
    if diff < 60 {
        if zh {
            "刚刚".into()
        } else {
            "just now".into()
        }
    } else if diff < 3600 {
        let mins = diff / 60;
        if zh {
            format!("{mins} 分钟前")
        } else {
            format!("{mins}m ago")
        }
    } else if diff < 86_400 {
        let hours = diff / 3600;
        if zh {
            format!("{hours} 小时前")
        } else {
            format!("{hours}h ago")
        }
    } else {
        let days = diff / 86_400;
        if zh {
            format!("{days} 天前")
        } else {
            format!("{days}d ago")
        }
    }
}

fn truncate_inline(text: &str, max_chars: usize) -> String {
    let clean = text.lines().next().unwrap_or("").trim();
    if clean.chars().count() <= max_chars {
        clean.to_owned()
    } else {
        let prefix: String = clean.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{prefix}…")
    }
}

fn build_tray_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let state = app.state::<TrayState>();
    let zh = state.is_zh();
    let syncing = state.syncing.load(Ordering::Relaxed);
    let last_error = state.last_error();

    let home = app.path().home_dir().ok();
    let config = home.as_deref().and_then(|h| auto_sync::load_config(h).ok());
    let history = home
        .as_deref()
        .map(|h| auto_sync::load_history(h, 1))
        .unwrap_or_default();
    let conflicts = home
        .as_deref()
        .and_then(|h| auto_sync::pending_conflicts(h).ok())
        .map(|items| items.len())
        .unwrap_or(0);

    let has_dest = config.as_ref().is_some_and(AutoSyncConfig::has_destination);
    let enabled = config.as_ref().is_some_and(|c| c.enabled);

    let primary_text = if syncing {
        if zh {
            "● 正在同步…"
        } else {
            "● Syncing…"
        }
        .to_owned()
    } else if !has_dest {
        if zh {
            "○ 自动同步未配置"
        } else {
            "○ Auto-sync not configured"
        }
        .to_owned()
    } else if enabled {
        let sched = config
            .as_ref()
            .map(|c| schedule_summary(c, zh))
            .unwrap_or_default();
        if zh {
            format!("● 自动同步已开启 · {sched}")
        } else {
            format!("● Auto-sync on · {sched}")
        }
    } else if zh {
        "○ 自动同步已暂停".to_owned()
    } else {
        "○ Auto-sync paused".to_owned()
    };

    let last_run = history.first();
    let last_error = last_error.or_else(|| last_run.and_then(|entry| entry.error.clone()));
    let incoming = last_run.map_or(0, |entry| entry.pull_issues.len());
    let last_line = if let Some(err) = last_error {
        let short = truncate_inline(&err, 36);
        if zh {
            format!("⚠ 上次失败：{short}")
        } else {
            format!("⚠ Last error: {short}")
        }
    } else if conflicts > 0 {
        if zh {
            format!("⚠ 待处理冲突：{conflicts} 项")
        } else {
            format!("⚠ Pending conflicts: {conflicts}")
        }
    } else if incoming > 0 {
        if zh {
            format!("⚠ 接收待处理：{incoming} 项")
        } else {
            format!("⚠ Incoming items need attention: {incoming}")
        }
    } else if let Some(entry) = last_run {
        let when = relative_time(entry.timestamp, zh);
        let pushed = entry.pushed_added + entry.pushed_updated;
        let pulled = entry.pulled_new + entry.pulled_updated;
        if entry.pulled_recovered > 0 {
            if zh {
                format!(
                    "上次同步：{when}（推 {pushed} · 拉 {pulled} · 补记 {}）",
                    entry.pulled_recovered
                )
            } else {
                format!(
                    "Last sync: {when} (↑{pushed} ↓{pulled} · {} recovered)",
                    entry.pulled_recovered
                )
            }
        } else if pushed > 0 || pulled > 0 {
            if zh {
                format!("上次同步：{when}（推 {pushed} · 拉 {pulled}）")
            } else {
                format!("Last sync: {when} (↑{pushed} ↓{pulled})")
            }
        } else if zh {
            format!("上次同步：{when}（已是最新）")
        } else {
            format!("Last sync: {when} (up to date)")
        }
    } else if zh {
        "尚未同步".to_owned()
    } else {
        "Not synced yet".to_owned()
    };

    let mut builder = MenuBuilder::new(app);
    builder = builder.item(
        &MenuItemBuilder::with_id(MENU_STATUS_PRIMARY, primary_text)
            .enabled(false)
            .build(app)?,
    );
    if let Some(target_text) = config.as_ref().and_then(|c| compact_target(c, zh)) {
        builder = builder.item(
            &MenuItemBuilder::with_id(MENU_STATUS_TARGET, target_text)
                .enabled(false)
                .build(app)?,
        );
    }
    builder = builder
        .item(
            &MenuItemBuilder::with_id(MENU_STATUS_LAST, last_line)
                .enabled(false)
                .build(app)?,
        )
        .item(&PredefinedMenuItem::separator(app)?)
        .item(
            &MenuItemBuilder::with_id(
                MENU_SYNC_NOW,
                if syncing {
                    if zh {
                        "正在同步…"
                    } else {
                        "Syncing…"
                    }
                } else if zh {
                    "立即同步"
                } else {
                    "Sync Now"
                },
            )
            .enabled(!syncing && has_dest)
            .build(app)?,
        );

    if has_dest {
        builder = builder.item(
            &MenuItemBuilder::with_id(
                MENU_TOGGLE_ENABLED,
                if enabled {
                    if zh {
                        "暂停自动同步"
                    } else {
                        "Pause Auto-Sync"
                    }
                } else if zh {
                    "开启自动同步"
                } else {
                    "Resume Auto-Sync"
                },
            )
            .enabled(!syncing)
            .build(app)?,
        );
    }

    builder = builder
        .item(
            &MenuItemBuilder::with_id(
                MENU_AUTO_SYNC_SETTINGS,
                if zh {
                    "自动同步设置…"
                } else {
                    "Auto-Sync Settings…"
                },
            )
            .build(app)?,
        )
        .item(&PredefinedMenuItem::separator(app)?)
        .item(
            &MenuItemBuilder::with_id(
                MENU_OPEN,
                if zh {
                    "打开 ThreadTote"
                } else {
                    "Open ThreadTote"
                },
            )
            .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id(
                MENU_CHECK_UPDATE,
                if zh {
                    "检查更新…"
                } else {
                    "Check for Updates…"
                },
            )
            .build(app)?,
        )
        .item(&PredefinedMenuItem::separator(app)?)
        .item(
            &MenuItemBuilder::with_id(
                MENU_QUIT,
                if zh {
                    "退出 ThreadTote"
                } else {
                    "Quit ThreadTote"
                },
            )
            .build(app)?,
        );

    builder.build()
}

pub fn refresh_tray_menu(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

pub fn set_tray_language(app: &AppHandle, zh: bool) {
    app.state::<TrayState>().set_zh(zh);
    refresh_tray_menu(app);
}

fn toggle_auto_sync_enabled(app: &AppHandle) {
    let Ok(home) = app.path().home_dir() else {
        return;
    };
    let Ok(mut config) = auto_sync::load_config(&home) else {
        return;
    };
    if !config.has_destination() {
        show_main_window(app);
        let _ = app.emit_to("main", "menu-action", "auto-sync-settings");
        return;
    }
    config.enabled = !config.enabled;
    if auto_sync::save_config(&home, &config).is_ok() {
        refresh_tray_menu(app);
        let _ = app.emit_to("main", "auto-sync-config-changed", &config);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_tray_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("ThreadTote")
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN => show_main_window(app),
            MENU_SYNC_NOW => trigger_tray_sync(app.clone(), SyncTrigger::Manual),
            MENU_TOGGLE_ENABLED => toggle_auto_sync_enabled(app),
            MENU_AUTO_SYNC_SETTINGS => {
                show_main_window(app);
                let _ = app.emit_to("main", "menu-action", "auto-sync-settings");
            }
            MENU_CHECK_UPDATE => {
                show_main_window(app);
                let _ = app.emit_to("main", "menu-action", "check-update");
            }
            MENU_QUIT => {
                app.state::<TrayState>().mark_quitting();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if !cfg!(target_os = "macos") {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main_window(tray.app_handle());
                }
            }
        });

    #[cfg(target_os = "macos")]
    {
        if let Ok(icon) = tauri::image::Image::from_bytes(TRAY_TEMPLATE_PNG) {
            builder = builder.icon_templated(icon);
        } else if let Some(icon) = app.default_window_icon().cloned() {
            builder = builder.icon(icon);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(icon) = app.default_window_icon().cloned() {
            builder = builder.icon(icon);
        }
    }

    builder.build(app)?;
    Ok(())
}

#[derive(Clone)]
pub(crate) struct SyncEvents {
    app: AppHandle,
    run_id: String,
    source: &'static str,
}

impl SyncEvents {
    pub(crate) fn emit(&self, progress: auto_sync::AutoSyncProgress) {
        let _ = self.app.emit(
            "auto-sync-progress",
            auto_sync::AutoSyncProgress {
                run_id: Some(self.run_id.clone()),
                source: Some(self.source.into()),
                ..progress
            },
        );
    }

    pub(crate) fn finish(&self, result: &Result<auto_sync::AutoSyncReport, String>) {
        let (stage, report, error) = match result {
            Ok(report) => ("completed", Some(report.clone()), None),
            Err(error) if error == "Sync cancelled." => ("cancelled", None, None),
            Err(error) => ("failed", None, Some(error.clone())),
        };
        self.emit(auto_sync::AutoSyncProgress {
            stage: stage.into(),
            report,
            error,
            ..Default::default()
        });
    }
}

pub(crate) struct SyncGuard {
    syncing: Arc<AtomicBool>,
    events: SyncEvents,
}

impl SyncGuard {
    pub(crate) fn run_id(&self) -> &str {
        &self.events.run_id
    }

    pub(crate) fn events(&self) -> SyncEvents {
        self.events.clone()
    }
}

impl Drop for SyncGuard {
    fn drop(&mut self) {
        self.events
            .app
            .state::<crate::AutoSyncCancel>()
            .end(self.run_id());
        self.events.emit(auto_sync::AutoSyncProgress {
            stage: "idle".into(),
            ..Default::default()
        });
        self.syncing.store(false, Ordering::SeqCst);
        if self.events.app.state::<TrayState>().is_quitting() {
            self.events.app.exit(0);
        } else {
            refresh_tray_menu(&self.events.app);
        }
    }
}

pub(crate) fn try_acquire_sync_guard(
    app: &AppHandle,
    source: &'static str,
    run_id: Option<String>,
) -> Option<SyncGuard> {
    let tray = app.state::<TrayState>();
    let syncing = Arc::clone(&tray.syncing);
    if tray.is_quitting()
        || !app
            .state::<crate::desktop_update::Installation>()
            .reserve_sync(&syncing)
    {
        return None;
    }
    refresh_tray_menu(app);
    Some(SyncGuard {
        syncing,
        events: SyncEvents {
            app: app.clone(),
            run_id: run_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            source,
        },
    })
}

fn trigger_tray_sync(app: AppHandle, trigger: SyncTrigger) {
    let source = if trigger == SyncTrigger::Manual {
        "manual"
    } else {
        "background"
    };
    let Some(guard) = try_acquire_sync_guard(&app, source, None) else {
        return;
    };
    let cancel = app
        .state::<crate::AutoSyncCancel>()
        .begin(guard.run_id(), &app.state::<TrayState>());
    let events = guard.events();
    let progress = events.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = guard;
        let Ok(home) = app.path().home_dir() else {
            return;
        };
        let result = tauri::async_runtime::spawn_blocking(move || {
            let config = auto_sync::load_config(&home)?;
            if !config.has_destination() {
                return Err("Auto-sync destination is not configured.".to_owned());
            }
            auto_sync::run_auto_sync_with_trigger(
                &home,
                Roots::new(&home),
                &config,
                SyncDirection::Both,
                trigger,
                &cancel,
                &mut |update| progress.emit(update),
            )
        })
        .await
        .map_err(|error| error.to_string())
        .and_then(|result| result);
        events.finish(&result);
        match result {
            Ok(report) => {
                app.state::<TrayState>()
                    .set_last_error(report.recording_error.clone());
                let _ = app.emit("auto-sync-completed", &report);
            }
            Err(error) if error == "Sync cancelled." => {}
            Err(error) => app.state::<TrayState>().set_last_error(Some(error)),
        }
    });
}

/// Returns local `(year, month, day, iso_weekday 1..=7, hour 0..=23, minute 0..=59)`.
fn local_calendar_now() -> Option<(i32, u32, u32, u8, u8, u8)> {
    #[cfg(unix)]
    {
        let out = std::process::Command::new("date")
            .arg("+%Y %m %d %u %H %M")
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8(out.stdout).ok()?;
        let parts: Vec<&str> = text.split_whitespace().collect();
        if parts.len() != 6 {
            return None;
        }
        Some((
            parts[0].parse().ok()?,
            parts[1].parse().ok()?,
            parts[2].parse().ok()?,
            parts[3].parse().ok()?,
            parts[4].parse().ok()?,
            parts[5].parse().ok()?,
        ))
    }
    #[cfg(windows)]
    {
        let out = threadtote_desktop::background_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "Get-Date -Format 'yyyy MM dd HH mm'; (Get-Date).DayOfWeek.value__",
            ])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8(out.stdout).ok()?;
        let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
        let first: Vec<&str> = lines.next()?.split_whitespace().collect();
        let dow_raw: u8 = lines.next()?.parse().ok()?;
        if first.len() != 5 {
            return None;
        }
        let iso_day = if dow_raw == 0 { 7 } else { dow_raw };
        Some((
            first[0].parse().ok()?,
            first[1].parse().ok()?,
            first[2].parse().ok()?,
            iso_day,
            first[3].parse().ok()?,
            first[4].parse().ok()?,
        ))
    }
}

pub fn spawn_background_sync_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_interval_run = Instant::now();
        let mut last_minute_key = String::new();
        let mut first_tick = true;

        loop {
            let sleep_secs = if first_tick { 15 } else { 30 };
            first_tick = false;
            let _ = tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(Duration::from_secs(sleep_secs));
            })
            .await;

            // Keep relative "Last sync: Xm ago" fresh even when no sync triggers.
            refresh_tray_menu(&app);

            let Ok(home) = app.path().home_dir() else {
                continue;
            };
            let Ok(config) = auto_sync::load_config(&home) else {
                continue;
            };
            if !config.enabled || !config.has_destination() {
                continue;
            }

            let schedule = config.schedule.clone().unwrap_or(SyncSchedule::Interval {
                minutes: config.interval_minutes.max(1),
            });

            let due = match schedule {
                SyncSchedule::Interval { minutes } => {
                    let interval = Duration::from_secs(minutes.max(1) * 60);
                    if last_interval_run.elapsed() >= interval {
                        last_interval_run = Instant::now();
                        true
                    } else {
                        false
                    }
                }
                SyncSchedule::Hourly { minute } => {
                    if let Some((y, m, d, _dow, hour, cur_min)) = local_calendar_now() {
                        let key = format!("{y}-{m}-{d}-{hour}-{cur_min}");
                        if cur_min == minute && key != last_minute_key {
                            last_minute_key = key;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                }
                SyncSchedule::Daily { hour, minute } => {
                    if let Some((y, m, d, _dow, cur_hour, cur_min)) = local_calendar_now() {
                        let key = format!("{y}-{m}-{d}-{cur_hour}-{cur_min}");
                        if cur_hour == hour && cur_min == minute && key != last_minute_key {
                            last_minute_key = key;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                }
                SyncSchedule::Weekly { days, hour, minute } => {
                    if let Some((y, m, d, iso_day, cur_hour, cur_min)) = local_calendar_now() {
                        let key = format!("{y}-{m}-{d}-{cur_hour}-{cur_min}");
                        if days.contains(&iso_day)
                            && cur_hour == hour
                            && cur_min == minute
                            && key != last_minute_key
                        {
                            last_minute_key = key;
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                }
            };

            if due {
                trigger_tray_sync(app.clone(), SyncTrigger::Automatic);
            }
        }
    });
}
