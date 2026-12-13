#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

const MENU_SETTINGS: &str = "settings";
const MENU_KEYS: &str = "receiving-keys";
const MENU_CHECK_UPDATE: &str = "check-update";
const MENU_OPEN_BUNDLE: &str = "open-bundle";
const MENU_OPEN_RESTORE_FOLDER: &str = "open-restore-folder";
const MENU_VIEW_EXPORT: &str = "view-export";
const MENU_VIEW_IMPORT: &str = "view-import";
const MENU_VIEW_SYNC: &str = "view-sync";
const MENU_UPDATE_FROM_BUNDLE: &str = "update-from-bundle";
const MENU_RESCAN: &str = "rescan";
const MENU_FIND: &str = "find";
const MENU_OPEN_GUIDE_EN: &str = "open-guide-en";
const MENU_OPEN_GUIDE_ZH: &str = "open-guide-zh";
const MENU_OPEN_GITHUB: &str = "open-github";
const MENU_OPEN_ISSUES: &str = "open-issues";
const MENU_OPEN_RELEASES: &str = "open-releases";

const URL_GITHUB: &str = "https://github.com/lee259/ThreadTote";
const URL_ISSUES: &str = "https://github.com/lee259/ThreadTote/issues";
const URL_RELEASES: &str = "https://github.com/lee259/ThreadTote/releases";
const URL_GUIDE_EN: &str = "https://github.com/lee259/ThreadTote/blob/main/docs/user-guide.md";
const URL_GUIDE_ZH: &str =
    "https://github.com/lee259/ThreadTote/blob/main/docs/user-guide.zh-CN.md";

fn label<'a>(zh: bool, en_text: &'a str, zh_text: &'a str) -> &'a str {
    if zh {
        zh_text
    } else {
        en_text
    }
}

fn about_metadata(zh: bool) -> AboutMetadata<'static> {
    AboutMetadata {
        name: Some("ThreadTote".into()),
        version: Some(env!("CARGO_PKG_VERSION").into()),
        copyright: Some("MIT License".into()),
        comments: Some(
            label(
                zh,
                "Move Codex and Claude Code sessions, workspaces, skills, memories, and reconnect checklists between machines.",
                "在多台设备之间迁移 Codex 与 Claude Code 的会话、工作区、技能、记忆与重连清单。",
            )
            .into(),
        ),
        website: Some(URL_GITHUB.into()),
        website_label: Some("GitHub".into()),
        ..Default::default()
    }
}

pub fn default_zh() -> bool {
    std::env::var("LANG")
        .or_else(|_| std::env::var("LC_ALL"))
        .map(|value| value.to_ascii_lowercase().starts_with("zh"))
        .unwrap_or(false)
}

pub fn build_menu(app: &AppHandle, zh: bool) -> tauri::Result<Menu<Wry>> {
    let check_update = MenuItem::with_id(
        app,
        MENU_CHECK_UPDATE,
        label(zh, "Check for Updates…", "检查更新…"),
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(
        app,
        MENU_SETTINGS,
        label(zh, "Settings…", "设置…"),
        true,
        Some("CmdOrCtrl+,"),
    )?;
    let receiving_keys = MenuItem::with_id(
        app,
        MENU_KEYS,
        label(zh, "Receiving Keys…", "接收密钥…"),
        true,
        Some("CmdOrCtrl+Shift+K"),
    )?;

    let open_bundle = MenuItem::with_id(
        app,
        MENU_OPEN_BUNDLE,
        label(zh, "Open Migration Bundle…", "打开迁移包…"),
        true,
        Some("CmdOrCtrl+O"),
    )?;
    let open_restore_folder = MenuItem::with_id(
        app,
        MENU_OPEN_RESTORE_FOLDER,
        label(zh, "Open Existing Restore Folder…", "打开已有恢复目录…"),
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;

    let view_sync = MenuItem::with_id(
        app,
        MENU_VIEW_SYNC,
        label(zh, "Sync", "同步"),
        true,
        Some("CmdOrCtrl+1"),
    )?;
    let view_export = MenuItem::with_id(
        app,
        MENU_VIEW_EXPORT,
        label(zh, "Export", "导出"),
        true,
        Some("CmdOrCtrl+2"),
    )?;
    let view_import = MenuItem::with_id(
        app,
        MENU_VIEW_IMPORT,
        label(zh, "Import", "导入"),
        true,
        Some("CmdOrCtrl+3"),
    )?;
    let update_from_bundle = MenuItem::with_id(
        app,
        MENU_UPDATE_FROM_BUNDLE,
        label(zh, "Update from Bundle", "从迁移包更新"),
        true,
        None::<&str>,
    )?;
    let rescan = MenuItem::with_id(
        app,
        MENU_RESCAN,
        label(zh, "Refresh Current View", "刷新当前页面"),
        true,
        Some("CmdOrCtrl+R"),
    )?;
    let find = MenuItem::with_id(
        app,
        MENU_FIND,
        label(zh, "Search Current List", "搜索当前清单"),
        true,
        Some("CmdOrCtrl+F"),
    )?;

    let guide = MenuItem::with_id(
        app,
        if zh {
            MENU_OPEN_GUIDE_ZH
        } else {
            MENU_OPEN_GUIDE_EN
        },
        label(zh, "User Guide", "使用指南"),
        true,
        None::<&str>,
    )?;
    let github = MenuItem::with_id(
        app,
        MENU_OPEN_GITHUB,
        label(zh, "GitHub Repository", "GitHub 仓库"),
        true,
        None::<&str>,
    )?;
    let issues = MenuItem::with_id(
        app,
        MENU_OPEN_ISSUES,
        label(zh, "Report an Issue", "反馈问题"),
        true,
        None::<&str>,
    )?;
    let releases = MenuItem::with_id(
        app,
        MENU_OPEN_RELEASES,
        label(zh, "Release Notes", "版本发布"),
        true,
        None::<&str>,
    )?;

    let about = PredefinedMenuItem::about(
        app,
        Some(label(zh, "About ThreadTote", "关于 ThreadTote")),
        Some(about_metadata(zh)),
    )?;

    #[cfg(target_os = "macos")]
    let app_submenu = Submenu::with_items(
        app,
        "ThreadTote",
        true,
        &[
            &about,
            &check_update,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &receiving_keys,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some(label(zh, "Services", "服务")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some(label(zh, "Hide ThreadTote", "隐藏 ThreadTote")))?,
            &PredefinedMenuItem::hide_others(app, Some(label(zh, "Hide Others", "隐藏其他")))?,
            &PredefinedMenuItem::show_all(app, Some(label(zh, "Show All", "全部显示")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(label(zh, "Quit ThreadTote", "退出 ThreadTote")))?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let file_submenu = Submenu::with_items(
        app,
        label(zh, "File", "文件"),
        true,
        &[
            &open_bundle,
            &open_restore_folder,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, Some(label(zh, "Close Window", "关闭窗口")))?,
        ],
    )?;

    #[cfg(not(target_os = "macos"))]
    let file_submenu = Submenu::with_items(
        app,
        label(zh, "File", "文件"),
        true,
        &[
            &open_bundle,
            &open_restore_folder,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &receiving_keys,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(label(zh, "Quit", "退出")))?,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        app,
        label(zh, "Edit", "编辑"),
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(label(zh, "Undo", "撤销")))?,
            &PredefinedMenuItem::redo(app, Some(label(zh, "Redo", "重做")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(label(zh, "Cut", "剪切")))?,
            &PredefinedMenuItem::copy(app, Some(label(zh, "Copy", "拷贝")))?,
            &PredefinedMenuItem::paste(app, Some(label(zh, "Paste", "粘贴")))?,
            &PredefinedMenuItem::select_all(app, Some(label(zh, "Select All", "全选")))?,
        ],
    )?;

    let view_submenu = Submenu::with_items(
        app,
        label(zh, "View", "视图"),
        true,
        &[
            &view_sync,
            &view_export,
            &view_import,
            &update_from_bundle,
            &PredefinedMenuItem::separator(app)?,
            &rescan,
            &find,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let window_submenu = Submenu::with_items(
        app,
        label(zh, "Window", "窗口"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(label(zh, "Minimize", "最小化")))?,
            &PredefinedMenuItem::maximize(app, Some(label(zh, "Zoom", "缩放")))?,
            &PredefinedMenuItem::fullscreen(
                app,
                Some(label(zh, "Toggle Full Screen", "进入/退出全屏")),
            )?,
        ],
    )?;

    #[cfg(not(target_os = "macos"))]
    let window_submenu = Submenu::with_items(
        app,
        label(zh, "Window", "窗口"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(label(zh, "Minimize", "最小化")))?,
            &PredefinedMenuItem::maximize(app, Some(label(zh, "Maximize", "最大化")))?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let help_submenu = Submenu::with_items(
        app,
        label(zh, "Help", "帮助"),
        true,
        &[&guide, &github, &issues, &releases],
    )?;

    #[cfg(not(target_os = "macos"))]
    let help_submenu = Submenu::with_items(
        app,
        label(zh, "Help", "帮助"),
        true,
        &[
            &guide,
            &github,
            &issues,
            &releases,
            &PredefinedMenuItem::separator(app)?,
            &check_update,
            &about,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let menu = Menu::with_items(
        app,
        &[
            &app_submenu,
            &file_submenu,
            &edit_submenu,
            &view_submenu,
            &window_submenu,
            &help_submenu,
        ],
    )?;

    #[cfg(not(target_os = "macos"))]
    let menu = Menu::with_items(
        app,
        &[
            &file_submenu,
            &edit_submenu,
            &view_submenu,
            &window_submenu,
            &help_submenu,
        ],
    )?;

    Ok(menu)
}

fn spawn_open_external_url(url: String) {
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(&url)
            .status();
        #[cfg(target_os = "windows")]
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn();
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let _ = std::process::Command::new("xdg-open").arg(&url).status();
    });
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(url.trim()).map_err(|_| "Invalid URL.".to_owned())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only http and https URLs are supported.".to_owned());
    }
    spawn_open_external_url(parsed.into());
    Ok(())
}

pub fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref();
    match id {
        MENU_OPEN_GUIDE_EN => {
            spawn_open_external_url(URL_GUIDE_EN.to_owned());
            return;
        }
        MENU_OPEN_GUIDE_ZH => {
            spawn_open_external_url(URL_GUIDE_ZH.to_owned());
            return;
        }
        MENU_OPEN_GITHUB => {
            spawn_open_external_url(URL_GITHUB.to_owned());
            return;
        }
        MENU_OPEN_ISSUES => {
            spawn_open_external_url(URL_ISSUES.to_owned());
            return;
        }
        MENU_OPEN_RELEASES => {
            spawn_open_external_url(URL_RELEASES.to_owned());
            return;
        }
        MENU_SETTINGS
        | MENU_KEYS
        | MENU_CHECK_UPDATE
        | MENU_OPEN_BUNDLE
        | MENU_OPEN_RESTORE_FOLDER
        | MENU_VIEW_EXPORT
        | MENU_VIEW_IMPORT
        | MENU_VIEW_SYNC
        | MENU_UPDATE_FROM_BUNDLE
        | MENU_RESCAN
        | MENU_FIND => {}
        _ => return,
    }

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit_to("main", "menu-action", id);
}

#[tauri::command]
pub fn sync_menu_language(app: AppHandle, language: String) -> Result<(), String> {
    let zh = language == "zh-CN";
    #[cfg(target_os = "macos")]
    {
        let menu = build_menu(&app, zh).map_err(|error| error.to_string())?;
        app.set_menu(menu).map_err(|error| error.to_string())?;
    }
    crate::desktop_tray::set_tray_language(&app, zh);
    Ok(())
}
