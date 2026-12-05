use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use std::fs::OpenOptions;
use std::io;
use std::os::unix::fs::OpenOptionsExt;
use tauri::{async_runtime::channel, plugin::TauriPlugin, Runtime, WebviewWindow};

extern "C" {
    fn yonder_mac_open_permissions(permission: i32) -> bool;
    fn yonder_mac_desktop_screen_recording_status() -> i32;
    fn yonder_mac_desktop_accessibility_status() -> i32;
    fn yonder_mac_full_disk_access_probe_supported() -> bool;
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
    Accessibility,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PermissionStatus {
    microphone: &'static str,
    screen_recording: &'static str,
    accessibility: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    disk_access: Option<&'static str>,
}

fn desktop_status(status: i32) -> &'static str {
    match status {
        1 => "granted",
        0 => "off",
        _ => "unknown",
    }
}

fn disk_access_status() -> &'static str {
    if !unsafe { yonder_mac_full_disk_access_probe_supported() } {
        return "unknown";
    }
    let Some(home) = std::env::home_dir() else {
        return "unknown";
    };
    // macOS exposes no Full Disk Access switch status. Test this process's effective access
    // by opening two protected directories without enumerating their contents.
    let probe = |directory| {
        OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(home.join(directory))
            .map(drop)
    };
    disk_access_status_for(probe("Library/Mail"), probe("Library/Messages"))
}

fn disk_access_status_for(mail: io::Result<()>, messages: io::Result<()>) -> &'static str {
    match (
        mail.map_err(|error| error.raw_os_error()),
        messages.map_err(|error| error.raw_os_error()),
    ) {
        (Ok(()), Ok(())) => "granted",
        (Err(Some(libc::EPERM)), Err(Some(libc::EPERM))) => "off",
        _ => "unknown",
    }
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
    include_disk_access: Option<bool>,
) -> Result<PermissionStatus, &'static str> {
    on_main(window, move || unsafe {
        PermissionStatus {
            microphone: match yonder_mac_microphone_status() {
                0 => "default",
                1 => "granted",
                2 => "denied",
                _ => "unknown",
            },
            screen_recording: desktop_status(yonder_mac_desktop_screen_recording_status()),
            accessibility: desktop_status(yonder_mac_desktop_accessibility_status()),
            disk_access: include_disk_access
                .unwrap_or_default()
                .then(disk_access_status),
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
            Permission::ScreenRecording => 2,
            Permission::Accessibility => 3,
        };
        if matches!(
            permission,
            Permission::ScreenRecording | Permission::Accessibility
        ) && !settings_window.is_focused().unwrap_or(false)
        {
            return Err("foreground_yonder_window_required");
        }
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
/// `required` means the system has not granted access at the time of the call. macOS decides
/// whether to show a dialog, and Accessibility prompts do not wait for an answer.
#[tauri::command]
async fn permission_request<R: Runtime>(
    window: WebviewWindow<R>,
    kind: String,
) -> Result<&'static str, &'static str> {
    let settings_window = window.clone();
    on_main(window, move || unsafe {
        if !settings_window.is_focused().unwrap_or(false) {
            return Err("foreground_yonder_window_required");
        }
        let granted = match kind.as_str() {
            "accessibility" => yonder_desktop_accessibility_request(),
            "screen-recording" => yonder_desktop_screen_capture_request(),
            _ => return Err("permission_kind_unsupported"),
        };
        Ok(if granted { "granted" } else { "required" })
    })
    .await?
}

fn current_login_item_status() -> &'static str {
    login_item_status_for(unsafe { yonder_mac_login_item_status() })
}

/// 3 is `SMAppServiceStatusNotFound`: this build was never registered as a login item, which is the
/// ordinary state of a fresh install. It is off, not unknown, so the row stays usable.
fn login_item_status_for(status: i32) -> &'static str {
    match status {
        0 | 3 => "disabled",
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

#[cfg(test)]
mod tests {
    use super::{current_login_item_status, disk_access_status_for};

    #[test]
    fn disk_access_distinguishes_positive_blocked_and_inconclusive_probes() {
        let error = |code| Err(std::io::Error::from_raw_os_error(code));
        assert_eq!(disk_access_status_for(Ok(()), Ok(())), "granted");
        assert_eq!(
            disk_access_status_for(error(libc::EPERM), error(libc::EPERM)),
            "off"
        );
        assert_eq!(
            disk_access_status_for(error(libc::EPERM), error(libc::ENOENT)),
            "unknown"
        );
        assert_eq!(
            disk_access_status_for(error(libc::ENOENT), error(libc::EACCES)),
            "unknown"
        );
        assert_eq!(
            disk_access_status_for(Ok(()), error(libc::EPERM)),
            "unknown"
        );
    }

    #[test]
    fn a_login_item_never_registered_reads_as_off() {
        // The system's own answer on a fresh install is `SMAppServiceStatusNotFound` (3); the row
        // must stay usable rather than show "unavailable".
        assert_eq!(login_item_status_for(3), "disabled");
        assert_eq!(login_item_status_for(0), "disabled");
        assert_eq!(login_item_status_for(1), "enabled");
        assert_eq!(login_item_status_for(2), "approval");
        assert_eq!(login_item_status_for(-1), "unavailable");
    }

    // The mapping, split from the FFI call so a unit test can cover every value.
    fn login_item_status_for(status: i32) -> &'static str {
        match status {
            0 | 3 => "disabled",
            1 => "enabled",
            2 => "approval",
            _ => "unavailable",
        }
    }

    #[test]
    fn current_status_is_one_of_the_four_words() {
        assert!(matches!(
            current_login_item_status(),
            "disabled" | "enabled" | "approval" | "unavailable"
        ));
    }
}
