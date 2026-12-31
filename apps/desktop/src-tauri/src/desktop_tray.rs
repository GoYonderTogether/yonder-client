use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[cfg(any(target_os = "macos", target_os = "windows"))]
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
};

const MAIN: &str = "main";
const PANEL: &str = "tray-panel";

// The main WebView owns the signed-in connector timers. When sent to the tray,
// let WebKit limit its CPU use without suspending those timers altogether.
#[cfg(target_os = "macos")]
pub(crate) fn configure_background_checks(windows: &mut [tauri::utils::config::WindowConfig]) {
    if let Some(window) = windows.iter_mut().find(|window| window.label == MAIN) {
        window.background_throttling =
            Some(tauri::utils::config::BackgroundThrottlingPolicy::Throttle);
    }
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn background_checks_only_keep_the_main_webview_schedulable() {
    use tauri::utils::config::{BackgroundThrottlingPolicy, WindowConfig};

    let mut windows = [PANEL, MAIN, "preview"].map(|label| WindowConfig {
        label: label.into(),
        ..Default::default()
    });
    windows[2].background_throttling = Some(BackgroundThrottlingPolicy::Suspend);
    let mut expected = windows.clone();
    expected[1].background_throttling = Some(BackgroundThrottlingPolicy::Throttle);
    configure_background_checks(&mut windows);
    assert_eq!(windows, expected);
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) const TRAY: &str = "yonder-tasks";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const PANEL_SIZE: (f64, f64) = (360.0, 300.0);
#[cfg(any(target_os = "macos", target_os = "windows"))]
const MENU_SIZE: (f64, f64) = (220.0, 100.0);

// Use a small RGBA image even when a Windows build has no usable default window icon.
#[cfg(any(target_os = "macos", target_os = "windows"))]
const TRAY_ICON: tauri::image::Image<'static> = tauri::include_image!("./icons/32x32.png");

#[derive(Default)]
pub struct TrayState {
    activity: Mutex<serde_json::Value>,
    /// The title currently written to the tray, so a per-second elapsed update only calls the
    /// platform when the visible text actually changes.
    recording_title: Mutex<Option<(bool, String)>>,
}

/// Elapsed recording time excluding pauses.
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

/// Keep a paused recording accessible until its owner actually ends it.
/// A missing or explicitly null `recording` field — the default from older publishers — means no recording.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn recording_title(activity: &serde_json::Value) -> Option<(bool, String)> {
    let recording = activity.get("recording")?;
    if recording.get("active").and_then(serde_json::Value::as_bool) != Some(true) {
        return None;
    }
    let paused = recording.get("paused").and_then(serde_json::Value::as_bool) == Some(true);
    let elapsed = recording
        .get("elapsedMs")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    Some((paused, short_duration(elapsed)))
}

// One status glyph on both platforms. The OS downsamples the RGBA image for the tray.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn recording_icon(paused: bool) -> tauri::image::Image<'static> {
    let mut pixels = Vec::with_capacity(64 * 64 * 4);
    for y in 0..64 {
        for x in 0..64 {
            let x = (x as f32 - 31.5).abs();
            let y = (y as f32 - 31.5).abs();
            let mark = if paused {
                (5.0..13.0).contains(&x) && y < 14.0
            } else {
                (x < 3.0 && y < 18.0)
                    || ((7.0..13.0).contains(&x) && y < 12.0)
                    || ((17.0..23.0).contains(&x) && y < 6.0)
            };
            let color = if mark {
                [255, 255, 255, 255]
            } else if x * x + y * y > 30.0 * 30.0 {
                [0, 0, 0, 0]
            } else if paused {
                [108, 117, 131, 255]
            } else {
                [227, 50, 66, 255]
            };
            pixels.extend(color);
        }
    }
    tauri::image::Image::new_owned(pixels, 64, 64)
}

/// macOS shows the title beside the icon; Windows has no tray title, so the same text goes in the
/// tooltip. Only call the platform when the text changed — the elapsed time ticks every second.
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn apply_recording_title(state: &TrayState, app: &AppHandle, title: Option<(bool, String)>) {
    let Ok(mut current) = state.recording_title.lock() else {
        return;
    };
    if *current == title {
        return;
    }
    let Some(tray) = app.tray_by_id(TRAY) else {
        return;
    };
    if current.as_ref().map(|v| v.0) != title.as_ref().map(|v| v.0) {
        let icon = match title.as_ref() {
            Some((paused, _)) => Some(recording_icon(*paused)),
            None => Some(TRAY_ICON.clone()),
        };
        if tray.set_icon(icon).is_err() {
            return;
        }
    }
    #[cfg(target_os = "macos")]
    let result = tray.set_title(title.as_ref().map(|v| v.1.as_str()));
    #[cfg(target_os = "windows")]
    let result = tray.set_tooltip(Some(match title.as_ref() {
        Some((paused, elapsed)) => format!(
            "{}  {} {elapsed}",
            app.package_info().name,
            if *paused { "Ⅱ" } else { "●" }
        ),
        None => app.package_info().name.clone(),
    }));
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
    assert_eq!(recording_title(&active), Some((false, "03:03".into())));
    let paused = serde_json::json!({ "recording": { "active": true, "paused": true, "elapsedMs": 5_000 } });
    assert_eq!(recording_title(&paused), Some((true, "00:05".into())));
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
        eprintln!("小未 tray setup incomplete: {e}");
    }
    let _ = app;
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn open_recording_on_click(button: MouseButton, activity: &serde_json::Value) -> bool {
    button == MouseButton::Left && recording_title(activity).is_some()
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
#[test]
fn only_left_click_on_an_active_recording_bypasses_the_panel() {
    for paused in [true, false] {
        let activity = serde_json::json!({ "recording": { "active": true, "paused": paused } });
        assert!(open_recording_on_click(MouseButton::Left, &activity));
        assert!(!open_recording_on_click(MouseButton::Right, &activity));
    }
    assert!(!open_recording_on_click(MouseButton::Left, &serde_json::json!({})));
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn setup_native(app: &AppHandle) -> Result<(), String> {
    // An unavailable WebView must not remove the user's route back to the main window.
    TrayIconBuilder::with_id(TRAY)
        .icon(TRAY_ICON.clone())
        .tooltip(&app.package_info().name)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                position,
                rect,
                ..
            } = event {
                let app = tray.app_handle();
                let open_recording = app.state::<TrayState>().activity.lock()
                    .is_ok_and(|activity| open_recording_on_click(button, &activity));
                if open_recording {
                    if let Some(panel) = app.get_webview_window(PANEL) {
                        let _ = panel.hide();
                    }
                    let _ = show_main(app);
                    if let Some(main) = app.get_webview_window(MAIN) {
                        let _ = main.eval("window.dispatchEvent(new Event('yonder-open-recording'))");
                    }
                } else if let Some(size) = panel_size(button) {
                    if toggle_panel(app, position, rect, size).is_err() {
                        let _ = show_main(app);
                    }
                }
            }
        })
        .build(app)
        .map_err(error)?;

    let builder = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("index.html?tray-panel=1".into()))
        .title(&app.package_info().name)
        .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
        .visible(false)
        .focused(false)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true);
    #[cfg(target_os = "windows")]
    let builder = builder.transparent(true).shadow(false);
    let panel = builder.build().map_err(error)?;
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{NSColor, NSWindow};
        // Setup runs on the main thread. Clip the whole Tauri-owned view with public AppKit
        // APIs so the WKWebView's opaque backing doesn't leave square corners.
        let pointer = panel.ns_window().map_err(error)?;
        let window = unsafe { &*(pointer as *const NSWindow) };
        if let Some(view) = window.contentView() {
            view.setWantsLayer(true);
            if let Some(layer) = view.layer() {
                window.setOpaque(false);
                window.setBackgroundColor(Some(&NSColor::clearColor()));
                layer.setMasksToBounds(true);
                layer.setCornerRadius(16.0);
            }
        }
    }
    #[cfg(target_os = "windows")]
    let _ = panel;
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn panel_size(button: MouseButton) -> Option<(f64, f64)> {
    match button {
        MouseButton::Right => Some(MENU_SIZE),
        MouseButton::Left => Some(PANEL_SIZE),
        _ => None,
    }
}

#[cfg(all(test, any(target_os = "macos", target_os = "windows")))]
#[test]
fn right_click_uses_the_compact_menu_and_left_click_keeps_the_task_panel() {
    assert_eq!(panel_size(MouseButton::Right), Some(MENU_SIZE));
    assert_eq!(panel_size(MouseButton::Left), Some(PANEL_SIZE));
    assert_eq!(panel_size(MouseButton::Middle), None);
    assert!(MENU_SIZE.1 < 160.0 && PANEL_SIZE.1 > 160.0);
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn toggle_panel(
    app: &AppHandle,
    cursor: PhysicalPosition<f64>,
    rect: tauri::Rect,
    (width, height): (f64, f64),
) -> Result<(), String> {
    let panel = app.get_webview_window(PANEL).ok_or("tray panel is unavailable")?;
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
    let width = (width * scale).min(right - left);
    let height = (height * scale).min(bottom - top);
    let target_size = PhysicalSize::new(width.round() as u32, height.round() as u32);
    if panel.is_visible().map_err(error)? && panel.inner_size().map_err(error)? == target_size {
        return panel.hide().map_err(error);
    }
    let x = (pos.x + (size.width - width) / 2.0).clamp(left, (right - width).max(left));
    let below = pos.y + size.height;
    let y = (if below + height <= bottom { below } else { pos.y - height })
        .clamp(top, (bottom - height).max(top));
    panel.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32)).map_err(error)?;
    panel.set_size(target_size).map_err(error)?;
    panel.show().map_err(error)?;
    panel.set_focus().map_err(error)
}
