use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
};

const MAIN: &str = "main";
const PANEL: &str = "tray-panel";
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) const TRAY: &str = "yonder-tasks";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const PANEL_SIZE: (f64, f64) = (360.0, 300.0);

#[derive(Default)]
pub struct TrayState {
    activity: Mutex<serde_json::Value>,
    /// The title currently written to the tray, so a per-second elapsed update only calls the
    /// platform when the visible text actually changes.
    recording_title: Mutex<Option<String>>,
}

/// `● mm:ss`, or `● h:mm:ss` past an hour — the menu bar shows whatever the platform allows.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn short_duration(ms: u64) -> String {
    let total = ms / 1000;
    let (hours, minutes, seconds) = (total / 3600, (total % 3600) / 60, total % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

/// The recording title the tray should show now, or `None` when nothing is recording or it is paused.
/// A missing or explicitly null `recording` field — the default from older publishers — means no recording.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn recording_title(activity: &serde_json::Value) -> Option<String> {
    let recording = activity.get("recording")?;
    if recording.get("active").and_then(serde_json::Value::as_bool) != Some(true) {
        return None;
    }
    // A paused recording keeps its card in the panel but leaves the menu bar, matching the page title.
    if recording.get("paused").and_then(serde_json::Value::as_bool) == Some(true) {
        return None;
    }
    let elapsed = recording
        .get("elapsedMs")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    Some(format!("● {}", short_duration(elapsed)))
}

/// macOS shows the title beside the icon; Windows has no tray title, so the same text goes in the
/// tooltip. Only call the platform when the text changed — the elapsed time ticks every second.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn apply_recording_title(state: &TrayState, app: &AppHandle, title: Option<String>) {
    let Ok(mut current) = state.recording_title.lock() else {
        return;
    };
    if *current == title {
        return;
    }
    let Some(tray) = app.tray_by_id(TRAY) else {
        return;
    };
    #[cfg(target_os = "macos")]
    let result = tray.set_title(title.as_deref());
    #[cfg(target_os = "windows")]
    let result = tray.set_tooltip(title.clone().or_else(|| Some("Yonder".to_string())));
    if result.is_ok() {
        *current = title;
    }
}

fn allowed(window: &WebviewWindow, label: &str) -> Result<(), String> {
    if cfg!(any(target_os = "macos", target_os = "windows")) && window.label() == label {
        Ok(())
    } else {
        Err("window not allowed".into())
    }
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn preference_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(error)?.join("desktop-close-behavior"))
}

fn close_behavior(app: &AppHandle) -> &'static str {
    let preference = preference_file(app)
        .and_then(|p| fs::read_to_string(p).map_err(error))
        .ok();
    resolve_close_behavior(preference.as_deref(), cfg!(target_os = "macos"))
}

fn resolve_close_behavior(preference: Option<&str>, macos: bool) -> &'static str {
    match preference.map(str::trim) {
        Some("tray") => "tray",
        Some("quit") => "quit",
        _ if macos => "tray",
        _ => "quit",
    }
}

#[cfg(test)]
#[test]
fn windows_requires_explicit_close_to_tray() {
    assert_eq!(resolve_close_behavior(None, false), "quit");
    assert_eq!(resolve_close_behavior(Some("unrecognized"), false), "quit");
    assert_eq!(resolve_close_behavior(Some("tray\n"), false), "tray");
    assert_eq!(resolve_close_behavior(None, true), "tray");
    assert_eq!(resolve_close_behavior(Some("quit"), true), "quit");
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
#[test]
fn recording_title_is_short_and_clears_when_not_active() {
    assert_eq!(short_duration(0), "00:00");
    assert_eq!(short_duration(63_000), "01:03");
    assert_eq!(short_duration(3_600_000), "1:00:00");
    assert_eq!(short_duration(3_723_000), "1:02:03");
    let active = serde_json::json!({ "recording": { "active": true, "paused": false, "elapsedMs": 183_000 } });
    assert_eq!(recording_title(&active).as_deref(), Some("● 03:03"));
    let paused = serde_json::json!({ "recording": { "active": true, "paused": true, "elapsedMs": 5_000 } });
    assert_eq!(recording_title(&paused), None);
    let ended = serde_json::json!({ "recording": { "active": false, "paused": false, "elapsedMs": 5_000 } });
    assert_eq!(recording_title(&ended), None);
    assert_eq!(recording_title(&serde_json::json!({ "groups": [] })), None);
    assert_eq!(recording_title(&serde_json::json!({ "recording": null })), None);
}

#[tauri::command]
pub fn get_desktop_close_behavior(window: WebviewWindow) -> Result<&'static str, String> {
    allowed(&window, MAIN)?;
    Ok(close_behavior(window.app_handle()))
}

#[tauri::command]
pub fn set_desktop_close_behavior(window: WebviewWindow, behavior: String) -> Result<(), String> {
    allowed(&window, MAIN)?;
    if !matches!(behavior.as_str(), "tray" | "quit") {
        return Err("invalid close behavior".into());
    }
    let path = preference_file(window.app_handle())?;
    fs::create_dir_all(path.parent().ok_or("missing config directory")?).map_err(error)?;
    fs::write(path, behavior).map_err(error)
}

#[tauri::command]
pub fn tray_get_activity(window: WebviewWindow) -> Result<serde_json::Value, String> {
    allowed(&window, PANEL)?;
    let state = window.state::<TrayState>();
    let activity = state.activity.lock().map_err(error)?.clone();
    Ok(activity)
}

#[tauri::command]
pub fn tray_publish_activity(
    window: WebviewWindow,
    activity: serde_json::Value,
) -> Result<(), String> {
    allowed(&window, MAIN)?;
    let app = window.app_handle();
    let state = app.state::<TrayState>();
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let title = recording_title(&activity);
    *state.activity.lock().map_err(error)? = activity;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    apply_recording_title(&state, app, title);
    // Notify only this webview without exposing other windows' events or interpolating data.
    if let Some(panel) = app.get_webview_window(PANEL) {
        panel.eval("window.dispatchEvent(new Event('yonder-tray-activity'))").map_err(error)?;
    }
    Ok(())
}

/// Actions the panel handles by forwarding to the main window. The main window is not raised:
/// the user is working in the panel and must not be interrupted (FLOATING-LAYER 7.3).
fn forwards_to_main(action: &str) -> bool {
    matches!(
        action,
        "settings"
            | "check-updates"
            | "recording-start"
            | "recording-pause"
            | "recording-resume"
            | "recording-stop"
    )
}

#[cfg(test)]
#[test]
fn recording_actions_forward_to_main_without_raising_it() {
    assert!(forwards_to_main("recording-start"));
    assert!(forwards_to_main("recording-pause"));
    assert!(forwards_to_main("recording-resume"));
    assert!(forwards_to_main("recording-stop"));
    assert!(forwards_to_main("settings"));
    assert!(forwards_to_main("check-updates"));
    assert!(!forwards_to_main("open-main"));
    assert!(!forwards_to_main("quit"));
    assert!(!forwards_to_main("dismiss"));
    assert!(!forwards_to_main("unrecognized"));
}

#[tauri::command]
pub fn tray_panel_action(window: WebviewWindow, action: String) -> Result<(), String> {
    allowed(&window, PANEL)?;
    let app = window.app_handle();
    match action.as_str() {
        "dismiss" => window.hide().map_err(error),
        "open-main" => {
            show_main(app)?;
            window.hide().map_err(error)
        }
        _ if forwards_to_main(&action) => {
            // Settings and updates open the main window and close the panel; recording actions leave the
            // window where it is and keep the panel open, so its card shows the new state right away.
            if action.starts_with("recording-") {
                return app.emit_to(MAIN, "tray-main-action", action).map_err(error);
            }
            show_main(app)?;
            app.emit_to(MAIN, "tray-main-action", action).map_err(error)?;
            window.hide().map_err(error)
        }
        "quit" => {
            // The panel asks for explicit confirmation before invoking this action.
            // ExitRequested runs the existing recorder plugin's finish path.
            app.exit(0);
            Ok(())
        }
        _ => Err("invalid tray action".into()),
    }
}

pub fn show_main(app: &AppHandle) -> Result<(), String> {
    let main = app.get_webview_window(MAIN).ok_or("main window is unavailable")?;
    main.show().map_err(error)?;
    main.unminimize().map_err(error)?;
    main.set_focus().map_err(error)
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    match event {
        tauri::WindowEvent::CloseRequested { api, .. } if window.label() == MAIN => {
            // For a normal close, leave the recorder plugin free to protect active audio
            // and pending uploads. If it does not intervene, Destroyed handles the panel.
            let app = window.app_handle();
            if close_behavior(app) == "tray"
                && app.tray_by_id(TRAY).is_some()
                && app.get_webview_window(PANEL).is_some()
                && window.hide().is_ok()
            {
                api.prevent_close();
            }
        }
        tauri::WindowEvent::Destroyed if window.label() == MAIN => {
            // The invisible panel must not keep the process alive after a normal close.
            if let Some(panel) = window.app_handle().get_webview_window(PANEL) {
                let _ = panel.destroy();
            }
        }
        tauri::WindowEvent::Focused(false) if window.label() == PANEL => {
            let _ = window.hide();
        }
        tauri::WindowEvent::CloseRequested { api, .. } if window.label() == PANEL => {
            api.prevent_close();
            let _ = window.hide();
        }
        _ => {}
    }
    let _ = (window, event);
}

pub fn setup(app: &AppHandle) {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if let Err(e) = setup_native(app) {
        // Don't prevent a normal close or leave an invisible window keeping the process alive.
        if let Some(panel) = app.get_webview_window(PANEL) {
            let _ = panel.destroy();
        }
        eprintln!("Yonder tray unavailable: {e}");
    }
    let _ = app;
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn setup_native(app: &AppHandle) -> Result<(), String> {
    let icon = app.default_window_icon().ok_or("desktop icon is unavailable")?;
    WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html?tray-panel=1".into()))
        .title("Yonder")
        .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
        .visible(false)
        .focused(false)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .build()
        .map_err(error)?;
    TrayIconBuilder::with_id(TRAY)
        .icon(icon.clone())
        .tooltip("Yonder")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                position,
                rect,
                ..
            } = event {
                let app = tray.app_handle();
                if toggle_panel(app, position, rect).is_err() {
                    // If the panel fails, clicking the tray remains a way to recover the main UI.
                    let _ = show_main(app);
                }
            }
        })
        .build(app)
        .map_err(error)?;
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn toggle_panel(
    app: &AppHandle,
    cursor: PhysicalPosition<f64>,
    rect: tauri::Rect,
) -> Result<(), String> {
    let panel = app.get_webview_window(PANEL).ok_or("tray panel is unavailable")?;
    if panel.is_visible().map_err(error)? {
        return panel.hide().map_err(error);
    }
    let monitor = panel.monitor_from_point(cursor.x, cursor.y).map_err(error)?
        .ok_or("tray is outside of a display")?;
    let scale = monitor.scale_factor();
    let pos = rect.position.to_physical::<f64>(scale);
    let size = rect.size.to_physical::<f64>(scale);
    let area = monitor.work_area();
    let left = f64::from(area.position.x);
    let top = f64::from(area.position.y);
    let right = left + f64::from(area.size.width);
    let bottom = top + f64::from(area.size.height);
    let width = (PANEL_SIZE.0 * scale).min(right - left);
    let height = (PANEL_SIZE.1 * scale).min(bottom - top);
    let x = (pos.x + (size.width - width) / 2.0).clamp(left, (right - width).max(left));
    let below = pos.y + size.height;
    let y = (if below + height <= bottom { below } else { pos.y - height })
        .clamp(top, (bottom - height).max(top));
    panel.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32)).map_err(error)?;
    panel.set_size(PhysicalSize::new(width.round() as u32, height.round() as u32)).map_err(error)?;
    panel.show().map_err(error)?;
    panel.set_focus().map_err(error)
}
