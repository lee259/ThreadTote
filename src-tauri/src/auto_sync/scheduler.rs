//! Background entry points, OS scheduling, autostart and Agent Stop hook installation.
use super::{atomic_write, AutoSyncConfig, AutostartStatus, SchedulerStatus, SyncSchedule};
#[cfg(windows)]
use crate::background_command;
use serde_json::{json, Value};
#[cfg(unix)]
use std::process::Command;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub fn resolve_cli_binary(home: &Path) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("THREADTOTE_CLI_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(current) = std::env::current_exe() {
        let stem = current
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        if stem.eq_ignore_ascii_case("threadtote") {
            return Some(current);
        }
        if let Some(dir) = current.parent() {
            let sibling = dir.join(if cfg!(windows) {
                "threadtote.exe"
            } else {
                "threadtote"
            });
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        let mut list = Vec::new();
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            list.push(PathBuf::from(local_app).join("ThreadTote/bin/threadtote.exe"));
        }
        list.push(home.join(".local/bin/threadtote.exe"));
        list
    } else {
        vec![
            home.join(".local/bin/threadtote"),
            PathBuf::from("/opt/homebrew/bin/threadtote"),
            PathBuf::from("/usr/local/bin/threadtote"),
        ]
    };
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn effective_schedule(config: &AutoSyncConfig) -> SyncSchedule {
    config.schedule.clone().unwrap_or(SyncSchedule::Interval {
        minutes: config.interval_minutes.max(1),
    })
}

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn render_launchd_plist(cli_path: &Path, schedule: &SyncSchedule, log_path: &Path) -> String {
    let schedule_xml = match schedule {
        SyncSchedule::Interval { minutes } => format!(
            "  <key>StartInterval</key>\n  <integer>{}</integer>",
            (*minutes).max(1) * 60
        ),
        SyncSchedule::Hourly { minute } => format!(
            "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Minute</key>\n    <integer>{minute}</integer>\n  </dict>"
        ),
        SyncSchedule::Daily { hour, minute } => format!(
            "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Hour</key>\n    <integer>{hour}</integer>\n    <key>Minute</key>\n    <integer>{minute}</integer>\n  </dict>"
        ),
        SyncSchedule::Weekly { days, hour, minute } => {
            let dicts: Vec<String> = days
                .iter()
                .map(|day| {
                    let launchd_day = day % 7;
                    format!(
                        "    <dict>\n      <key>Weekday</key>\n      <integer>{launchd_day}</integer>\n      <key>Hour</key>\n      <integer>{hour}</integer>\n      <key>Minute</key>\n      <integer>{minute}</integer>\n    </dict>"
                    )
                })
                .collect();
            format!(
                "  <key>StartCalendarInterval</key>\n  <array>\n{}\n  </array>",
                dicts.join("\n")
            )
        }
    };
    let bin = xml_escape(&cli_path.to_string_lossy());
    let log = xml_escape(&log_path.to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.agentmigration.threadtote.autosync</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bin}</string>
    <string>auto-sync</string>
    <string>run</string>
  </array>
{schedule_xml}
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
"#
    )
}

pub fn render_systemd_units(cli_path: &Path, schedule: &SyncSchedule) -> (String, String) {
    let service = format!(
        "[Unit]\nDescription=ThreadTote automatic incremental sync\n\n[Service]\nType=oneshot\nExecStart=\"{}\" auto-sync run\n",
        cli_path.to_string_lossy()
    );
    let trigger = match schedule {
        SyncSchedule::Interval { minutes } => {
            format!("OnBootSec=2min\nOnUnitActiveSec={}min", (*minutes).max(1))
        }
        SyncSchedule::Hourly { minute } => format!("OnCalendar=*-*-* *:{minute:02}:00"),
        SyncSchedule::Daily { hour, minute } => {
            format!("OnCalendar=*-*-* {hour:02}:{minute:02}:00")
        }
        SyncSchedule::Weekly { days, hour, minute } => {
            let names: Vec<&str> = days
                .iter()
                .filter_map(|d| match d {
                    1 => Some("Mon"),
                    2 => Some("Tue"),
                    3 => Some("Wed"),
                    4 => Some("Thu"),
                    5 => Some("Fri"),
                    6 => Some("Sat"),
                    7 => Some("Sun"),
                    _ => None,
                })
                .collect();
            format!(
                "OnCalendar={} *-*-* {hour:02}:{minute:02}:00",
                names.join(",")
            )
        }
    };
    let timer = format!(
        "[Unit]\nDescription=ThreadTote automatic sync timer\n\n[Timer]\n{trigger}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n"
    );
    (service, timer)
}

pub fn scheduler_status(home: &Path) -> SchedulerStatus {
    let cli_path = resolve_cli_binary(home);
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        let installed = plist.is_file();
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "launchd".into(),
            target_path: Some(plist),
            cli_path,
            detail: if installed {
                "macOS LaunchAgent is installed and runs even when ThreadTote is closed.".into()
            } else {
                "macOS LaunchAgent is not installed.".into()
            },
        };
    }
    #[cfg(target_os = "windows")]
    {
        let installed = background_command("schtasks")
            .args(["/Query", "/TN", "ThreadTote AutoSync"])
            .output()
            .is_ok_and(|out| out.status.success());
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "schtasks".into(),
            target_path: None,
            cli_path,
            detail: if installed {
                "Windows Scheduled Task 'ThreadTote AutoSync' is installed.".into()
            } else {
                "Windows Scheduled Task is not installed.".into()
            },
        };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let timer = home.join(".config/systemd/user/threadtote-autosync.timer");
        let installed = timer.is_file();
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "systemd".into(),
            target_path: Some(timer),
            cli_path,
            detail: if installed {
                "systemd user timer is installed.".into()
            } else {
                "systemd user timer is not installed.".into()
            },
        };
    }
}

pub fn install_scheduler(
    home: &Path,
    config: &AutoSyncConfig,
    cli_override: Option<&Path>,
) -> Result<SchedulerStatus, String> {
    let schedule = effective_schedule(config);
    schedule.validate()?;
    let cli_path = cli_override
        .map(PathBuf::from)
        .or_else(|| resolve_cli_binary(home))
        .ok_or_else(|| {
            "Could not find the 'threadtote' CLI binary. Install the CLI first (see README) so background sync can run when the app is closed.".to_owned()
        })?;

    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        let log_path = home.join("Library/Logs/ThreadTote-autosync.log");
        let content = render_launchd_plist(&cli_path, &schedule, &log_path);
        atomic_write(&plist, content.as_bytes())?;
        let _ = Command::new("launchctl")
            .args(["unload", &plist.to_string_lossy()])
            .output();
        let load = Command::new("launchctl")
            .args(["load", "-w", &plist.to_string_lossy()])
            .output();
        if let Ok(out) = load {
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
                if !err.is_empty() {
                    return Err(format!(
                        "LaunchAgent written, but launchctl load failed: {err}"
                    ));
                }
            }
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(target_os = "windows")]
    {
        let task_cmd = format!("\"{}\" auto-sync run", cli_path.to_string_lossy());
        let mut args: Vec<String> = vec![
            "/Create".into(),
            "/F".into(),
            "/TN".into(),
            "ThreadTote AutoSync".into(),
            "/TR".into(),
            task_cmd,
        ];
        match schedule {
            SyncSchedule::Interval { minutes } => {
                args.extend([
                    "/SC".into(),
                    "MINUTE".into(),
                    "/MO".into(),
                    minutes.max(1).to_string(),
                ]);
            }
            SyncSchedule::Hourly { minute } => {
                args.extend([
                    "/SC".into(),
                    "HOURLY".into(),
                    "/ST".into(),
                    format!("00:{minute:02}"),
                ]);
            }
            SyncSchedule::Daily { hour, minute } => {
                args.extend([
                    "/SC".into(),
                    "DAILY".into(),
                    "/ST".into(),
                    format!("{hour:02}:{minute:02}"),
                ]);
            }
            SyncSchedule::Weekly { days, hour, minute } => {
                let day_names: Vec<&str> = days
                    .iter()
                    .filter_map(|d| match d {
                        1 => Some("MON"),
                        2 => Some("TUE"),
                        3 => Some("WED"),
                        4 => Some("THU"),
                        5 => Some("FRI"),
                        6 => Some("SAT"),
                        7 => Some("SUN"),
                        _ => None,
                    })
                    .collect();
                args.extend([
                    "/SC".into(),
                    "WEEKLY".into(),
                    "/D".into(),
                    day_names.join(","),
                    "/ST".into(),
                    format!("{hour:02}:{minute:02}"),
                ]);
            }
        }
        let output = background_command("schtasks")
            .args(&args)
            .output()
            .map_err(|error| format!("Failed to run schtasks: {error}"))?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(format!("Could not create Windows Scheduled Task: {detail}"));
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let unit_dir = home.join(".config/systemd/user");
        let (service, timer) = render_systemd_units(&cli_path, &schedule);
        atomic_write(
            &unit_dir.join("threadtote-autosync.service"),
            service.as_bytes(),
        )?;
        atomic_write(
            &unit_dir.join("threadtote-autosync.timer"),
            timer.as_bytes(),
        )?;
        let _ = Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .output();
        let _ = Command::new("systemctl")
            .args(["--user", "enable", "--now", "threadtote-autosync.timer"])
            .output();
        return Ok(scheduler_status(home));
    }
}

pub fn uninstall_scheduler(home: &Path) -> Result<SchedulerStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        if plist.is_file() {
            let _ = Command::new("launchctl")
                .args(["unload", "-w", &plist.to_string_lossy()])
                .output();
            fs::remove_file(&plist)
                .map_err(|error| format!("Could not remove LaunchAgent plist: {error}"))?;
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = background_command("schtasks")
            .args(["/Delete", "/F", "/TN", "ThreadTote AutoSync"])
            .output();
        return Ok(scheduler_status(home));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let unit_dir = home.join(".config/systemd/user");
        let _ = Command::new("systemctl")
            .args(["--user", "disable", "--now", "threadtote-autosync.timer"])
            .output();
        let _ = fs::remove_file(unit_dir.join("threadtote-autosync.timer"));
        let _ = fs::remove_file(unit_dir.join("threadtote-autosync.service"));
        let _ = Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .output();
        return Ok(scheduler_status(home));
    }
}

pub fn default_agent_hook_command(threadtote_bin: &str) -> String {
    format!("{threadtote_bin} auto-sync run --push-only >/dev/null 2>&1 &")
}

fn install_agent_hook_in_json(
    settings_path: &Path,
    label: &str,
    event: &str,
    command: &str,
) -> Result<PathBuf, String> {
    let event = event.trim();
    if event.is_empty() {
        return Err("Agent hook event name cannot be empty.".into());
    }
    let command = command.trim();
    if command.is_empty() {
        return Err("Agent hook command cannot be empty.".into());
    }
    if let Some(parent) = settings_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {label} directory: {error}"))?;
    }
    let mut settings: Value = if settings_path.exists() {
        let text = fs::read_to_string(settings_path)
            .map_err(|error| format!("Could not read {label}: {error}"))?;
        serde_json::from_str(&text).map_err(|error| format!("Invalid {label}: {error}"))?
    } else {
        json!({})
    };

    let obj = settings
        .as_object_mut()
        .ok_or_else(|| format!("{label} root must be a JSON object"))?;
    let hooks_obj = obj
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| format!("{label} 'hooks' must be an object"))?;
    let event_list = hooks_obj
        .entry(event.to_owned())
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| format!("{label} 'hooks.{event}' must be an array"))?;

    let mut updated = false;
    for entry in event_list.iter_mut() {
        if let Some(hooks) = entry.get_mut("hooks").and_then(Value::as_array_mut) {
            for hook in hooks.iter_mut() {
                if hook["command"]
                    .as_str()
                    .is_some_and(|cmd| cmd.contains("threadtote") && cmd.contains("auto-sync"))
                {
                    hook["command"] = Value::String(command.to_owned());
                    updated = true;
                }
            }
        }
    }

    if !updated {
        event_list.push(json!({
            "hooks": [
                {
                    "type": "command",
                    "command": command,
                }
            ]
        }));
    }
    let formatted = serde_json::to_vec_pretty(&settings)
        .map_err(|error| format!("Could not serialize {label}: {error}"))?;
    atomic_write(settings_path, &formatted)?;
    Ok(settings_path.to_path_buf())
}

pub fn install_claude_stop_hook(
    claude_home: &Path,
    threadtote_bin: &str,
    event: Option<&str>,
    command: Option<&str>,
) -> Result<PathBuf, String> {
    let default_cmd = default_agent_hook_command(threadtote_bin);
    install_agent_hook_in_json(
        &claude_home.join("settings.json"),
        "Claude settings.json",
        event.unwrap_or("Stop"),
        command.unwrap_or(&default_cmd),
    )
}

pub fn install_codex_stop_hook(
    codex_home: &Path,
    threadtote_bin: &str,
    event: Option<&str>,
    command: Option<&str>,
) -> Result<PathBuf, String> {
    let default_cmd = default_agent_hook_command(threadtote_bin);
    install_agent_hook_in_json(
        &codex_home.join("hooks.json"),
        "Codex hooks.json",
        event.unwrap_or("Stop"),
        command.unwrap_or(&default_cmd),
    )
}

pub fn render_autostart_plist(app_exe: &Path) -> String {
    let bin = xml_escape(&app_exe.to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.agentmigration.desktop.autostart</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bin}</string>
    <string>--background</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
"#
    )
}

pub fn render_autostart_desktop_entry(app_exe: &Path) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=ThreadTote\nExec=\"{}\" --background\nX-GNOME-Autostart-enabled=true\n",
        app_exe.to_string_lossy()
    )
}

pub fn autostart_status(home: &Path) -> AutostartStatus {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.desktop.autostart.plist");
        let enabled = plist.is_file();
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "launchd".into(),
            detail: if enabled {
                "ThreadTote launches silently in the menu bar at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
    #[cfg(target_os = "windows")]
    {
        let _ = home;
        let enabled = background_command("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "ThreadTote",
            ])
            .output()
            .is_ok_and(|out| out.status.success());
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "registry".into(),
            detail: if enabled {
                "ThreadTote launches silently in the system tray at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let desktop_file = home.join(".config/autostart/threadtote.desktop");
        let enabled = desktop_file.is_file();
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "xdg-autostart".into(),
            detail: if enabled {
                "ThreadTote launches silently in the background at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
}

pub fn set_autostart(
    home: &Path,
    app_exe: &Path,
    enabled: bool,
) -> Result<AutostartStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.desktop.autostart.plist");
        if enabled {
            let content = render_autostart_plist(app_exe);
            atomic_write(&plist, content.as_bytes())?;
        } else if plist.is_file() {
            fs::remove_file(&plist)
                .map_err(|error| format!("Could not remove autostart LaunchAgent: {error}"))?;
        }
        return Ok(autostart_status(home));
    }
    #[cfg(target_os = "windows")]
    {
        let _ = home;
        if enabled {
            let cmd = format!("\"{}\" --background", app_exe.to_string_lossy());
            let output = background_command("reg")
                .args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "ThreadTote",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &cmd,
                    "/f",
                ])
                .output()
                .map_err(|error| format!("Failed to update Windows startup entry: {error}"))?;
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                return Err(format!("Could not enable launch at login: {detail}"));
            }
        } else {
            let _ = background_command("reg")
                .args([
                    "delete",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "ThreadTote",
                    "/f",
                ])
                .output();
        }
        return Ok(autostart_status(home));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let desktop_file = home.join(".config/autostart/threadtote.desktop");
        if enabled {
            let content = render_autostart_desktop_entry(app_exe);
            atomic_write(&desktop_file, content.as_bytes())?;
        } else if desktop_file.is_file() {
            fs::remove_file(&desktop_file)
                .map_err(|error| format!("Could not remove autostart entry: {error}"))?;
        }
        return Ok(autostart_status(home));
    }
}
