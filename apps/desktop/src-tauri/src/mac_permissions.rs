use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use tauri::{async_runtime::channel, plugin::TauriPlugin, Runtime, WebviewWindow};

extern "C" {
    fn yonder_mac_open_permissions(permission: i32) -> bool;
    fn yonder_mac_desktop_screen_recording_status() -> i32;
    fn yonder_mac_microphone_status() -> i32;
    fn yonder_mac_request_microphone(
        context: *mut c_void,
        complete: extern "C" fn(*mut c_void, bool),
    );
    fn yonder_mac_login_item_status() -> i32;
    fn yonder_mac_set_login_item(enabled: bool) -> bool;
    // The two desktop permissions' prompting halves, defined in apple/DesktopControl.mm: each raises
    // macOS's own authorization dialog and answers what the system says afterwards.
    fn yonder_desktop_accessibility_request() -> bool;
    fn yonder_desktop_screen_capture_request() -> bool;
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Permission {
    Microphone,
    Notifications,
    ScreenRecording,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PermissionStatus {
    microphone: &'static str,
    screen_recording: &'static str,
}

async fn on_main<R: Runtime, T: Send + 'static>(
    window: WebviewWindow<R>,
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, &'static str> {
    if window.label() != "main" {
        return Err("window_not_allowed");
    }
    let (sender, mut receiver) = channel(1);
    window
        .run_on_main_thread(move || {
            let result = work();
            let _ = sender.try_send(result);
        })
        .map_err(|_| "main_thread_unavailable")?;
    receiver.recv().await.ok_or("main_thread_unavailable")
}

#[tauri::command]
async fn permission_status<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<PermissionStatus, &'static str> {
    on_main(window, || unsafe {
        PermissionStatus {
            microphone: match yonder_mac_microphone_status() {
                0 => "default",
                1 => "granted",
                2 => "denied",
                _ => "unknown",
            },
            screen_recording: match yonder_mac_desktop_screen_recording_status() {
                1 => "granted",
                0 => "off",
                _ => "unknown",
            },
        }
    })
    .await
}

#[tauri::command]
async fn open_settings<R: Runtime>(
    window: WebviewWindow<R>,
    permission: Permission,
) -> Result<(), &'static str> {
    let settings_window = window.clone();
    on_main(window, move || {
        let pane = match permission {
            Permission::Microphone => 0,
            Permission::Notifications => 1,
            Permission::ScreenRecording => {
                if !settings_window.is_focused().unwrap_or(false) {
                    return Err("foreground_yonder_window_required");
                }
                2
            }
        };
        unsafe { yonder_mac_open_permissions(pane) }
            .then_some(())
            .ok_or("system_settings_unavailable")
    })
    .await?
}

#[tauri::command]
async fn request_microphone<R: Runtime>(window: WebviewWindow<R>) -> Result<bool, &'static str> {
    extern "C" fn complete(context: *mut c_void, granted: bool) {
        let sender = unsafe { Box::from_raw(context.cast::<tauri::async_runtime::Sender<bool>>()) };
        let _ = sender.try_send(granted);
    }

    let (sender, mut receiver) = channel(1);
    on_main(window, move || unsafe {
        // AVFoundation invokes the completion exactly once, which releases the sender.
        yonder_mac_request_microphone(Box::into_raw(Box::new(sender)).cast(), complete);
    })
    .await?;
    receiver.recv().await.ok_or("microphone_request_failed")
}

/// Ask macOS for one desktop permission (`accessibility` or `screen-recording`).
///
/// The dialog is the system's, naming Yonder, and only the owner can answer it: this makes it
/// appear and reports the answer at that moment. `required` after this means the owner has not
/// answered yet — nothing here may press Allow, and nothing pretends the permission is granted.
/// Calling it again for the same process only re-reads the answer macOS already holds.
#[tauri::command]
async fn permission_request<R: Runtime>(
    window: WebviewWindow<R>,
    kind: String,
) -> Result<&'static str, &'static str> {
    on_main(window, move || unsafe {
        Ok(match kind.as_str() {
            "accessibility" => {
                if yonder_desktop_accessibility_request() {
                    "granted"
                } else {
                    "required"
                }
            }
            "screen-recording" => {
                if yonder_desktop_screen_capture_request() {
                    "granted"
                } else {
                    "required"
                }
            }
            _ => return Err("permission_kind_unsupported"),
        })
    })
    .await?
}

fn current_login_item_status() -> &'static str {
    match unsafe { yonder_mac_login_item_status() } {
        0 => "disabled",
        1 => "enabled",
        2 => "approval",
        _ => "unavailable",
    }
}

#[tauri::command]
async fn login_item_status<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<&'static str, &'static str> {
    on_main(window, current_login_item_status).await
}

#[tauri::command]
async fn set_login_item<R: Runtime>(
    window: WebviewWindow<R>,
    enabled: bool,
) -> Result<&'static str, &'static str> {
    on_main(window, move || {
        if unsafe { yonder_mac_set_login_item(enabled) } {
            Ok(current_login_item_status())
        } else {
            Err("login_item_update_failed")
        }
    })
    .await?
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("yonder-mac-permissions")
        .invoke_handler(tauri::generate_handler![
            permission_status,
            permission_request,
            open_settings,
            request_microphone,
            login_item_status,
            set_login_item,
        ])
        .build()
}
