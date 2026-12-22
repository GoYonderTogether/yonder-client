use serde_json::Value;
use tauri::{plugin::TauriPlugin, AppHandle, Manager, Runtime};

#[cfg(not(target_os = "android"))]
use std::sync::Mutex;
#[cfg(not(target_os = "android"))]
use tauri::Emitter;

#[cfg(not(target_os = "android"))]
static PENDING_OPEN: Mutex<Option<Value>> = Mutex::new(None);

#[cfg(target_os = "android")]
struct AndroidNotifications<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(any(target_os = "ios", target_os = "macos"))]
#[path = "notifications_apple.rs"]
mod apple;

#[cfg(target_os = "ios")]
#[path = "notifications_ios.rs"]
mod ios;
#[cfg(target_os = "ios")]
pub use ios::install_ios_delegate;

#[cfg(target_os = "macos")]
#[path = "notifications_macos.rs"]
mod macos;

#[cfg(target_os = "ios")]
#[path = "notifications_place.rs"]
mod place;

#[cfg(target_os = "ios")]
#[tauri::command]
async fn prepare_place_reminder() -> Result<(), &'static str> {
    place::prepare().await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn schedule_place_reminder(latitude: f64, longitude: f64, chinese: bool) -> Result<(), &'static str> {
    place::schedule(latitude, longitude, chinese).await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn place_reminder_pending() -> bool {
    place::pending().await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn cancel_place_reminder() {
    place::cancel().await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn prepare_location() -> Result<(), &'static str> {
    place::prepare_location().await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn current_location() -> Result<place::LocationFix, &'static str> {
    place::current_location().await
}

#[tauri::command]
async fn request_permission<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    return android(&app, "requestPermission").await;
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    {
        let _ = app;
        Ok(apple::permission(true).await == "granted")
    }
    #[cfg(all(desktop, not(target_os = "macos")))]
    return Ok(permission_status(app).await? == "granted");
}

// Query the same AppUserModelID used by the installed Tauri notification plugin.
// A failed query (e.g. an unregistered development binary) says nothing about permission.
#[cfg(windows)]
fn windows_permission(identifier: &str) -> &'static str {
    use windows::core::HSTRING;
    use windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};
    match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(identifier))
        .and_then(|notifier| notifier.Setting())
    {
        Ok(NotificationSetting::Enabled) => "granted",
        Ok(_) => "denied",
        Err(_) => "unknown",
    }
}

#[tauri::command]
async fn permission_status<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    #[cfg(target_os = "android")]
    return android(&app, "permissionStatus").await;
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    {
        let _ = app;
        Ok(apple::settings(false).await.into())
    }
    #[cfg(windows)]
    return Ok(windows_permission(&app.config().identifier).into());
    #[cfg(all(desktop, not(any(windows, target_os = "macos"))))]
    {
        let _ = app;
        Ok("unknown".into())
    }
}

#[cfg(desktop)]
#[tauri::command]
async fn open_settings<R: Runtime>(app: AppHandle<R>) -> bool {
    #[cfg(windows)]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url("ms-settings:notifications", None::<&str>)
            .is_ok()
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        false
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn open_settings<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    android(&app, "openSettings").await
}

#[cfg(target_os = "ios")]
#[tauri::command]
async fn open_settings() -> bool {
    ios::open_settings().await
}

#[cfg(target_os = "ios")]
#[tauri::command]
fn set_badge_count(count: u32) {
    ios::set_badge_count(count);
}

#[tauri::command]
async fn push_registration<R: Runtime>(app: AppHandle<R>) -> Result<Option<Value>, String> {
    #[cfg(target_os = "android")]
    return android(&app, "pushRegistration").await;
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        Ok(ios::registration().await)
    }
    #[cfg(desktop)]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
async fn take_open<R: Runtime>(app: AppHandle<R>) -> Result<Option<Value>, String> {
    #[cfg(target_os = "android")]
    return android(&app, "takeOpen").await;
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(PENDING_OPEN.lock().expect("notification tap lock").take())
    }
}

#[cfg(desktop)]
#[tauri::command]
async fn show_desktop<R: Runtime>(
    app: AppHandle<R>,
    title: String,
    body: String,
    target: Value,
    sound: bool,
    bot: Option<Value>,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    if apple::permission(false).await != "granted" {
        return Ok(false);
    }
    #[cfg(windows)]
    if windows_permission(&app.config().identifier) == "denied" {
        return Ok(false);
    }
    // The explicit settings check must work while its own window is in front.
    if target.get("notificationId").and_then(Value::as_str) != Some("notification-test")
        && app
            .webview_windows()
            .values()
            .any(|window| window.is_focused().unwrap_or(false))
    {
        return Ok(false);
    }
    #[cfg(target_os = "macos")]
    {
        macos::show(title, body, target, sound, bot).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = bot;
        let id = target
            .get("conversationId")
            .and_then(Value::as_str)
            .map(notification_id);
        let builder = app.notification().builder();
        let builder = match id {
            Some(id) => builder.id(id),
            None => builder,
        };
        #[cfg(target_os = "windows")]
        let default_sound = "Default";
        #[cfg(not(target_os = "windows"))]
        let default_sound = "message-new-instant";
        let builder = if sound {
            builder.sound(default_sound)
        } else {
            builder
        };
        builder
            .title(title)
            .body(body)
            .extra("yonderTarget", target)
            .show()
            .map(|_| true)
            .map_err(|error| error.to_string())
    }
}

/// A stable id per conversation, so a later read can take the notification down and a newer
/// message replaces the older one instead of stacking.
#[cfg(all(desktop, not(target_os = "macos")))]
fn notification_id(conversation_id: &str) -> i32 {
    let hash = conversation_id
        .bytes()
        .fold(5381u32, |hash, byte| hash.wrapping_mul(33) ^ u32::from(byte));
    (hash & 0x7fff_ffff) as i32
}

/// Remove only the conversation that was read.
#[cfg(desktop)]
#[tauri::command]
async fn dismiss_desktop<R: Runtime>(
    app: AppHandle<R>,
    conversation_id: String,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        macos::dismiss(&conversation_id);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        app.notification()
            .remove_active(vec![notification_id(&conversation_id)])
            .map_err(|error| error.to_string())
    }
}

#[cfg(target_os = "android")]
async fn android<R: Runtime, T: serde::de::DeserializeOwned>(
    app: &AppHandle<R>,
    method: &str,
) -> Result<T, String> {
    app.state::<AndroidNotifications<R>>()
        .0
        .run_mobile_plugin_async(method, ())
        .await
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "android"))]
fn notify_open<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(desktop)]
        {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = window.emit("yonder-notification-open", ());
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("yonder-notifications");
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        request_permission,
        permission_status,
        open_settings,
        push_registration,
        take_open,
        show_desktop,
        dismiss_desktop
    ]);
    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        request_permission,
        permission_status,
        open_settings,
        push_registration,
        take_open
    ]);
    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        request_permission,
        permission_status,
        open_settings,
        set_badge_count,
        push_registration,
        take_open,
        prepare_place_reminder,
        schedule_place_reminder,
        place_reminder_pending,
        cancel_place_reminder,
        prepare_location,
        current_location
    ]);

    builder
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            app.manage(AndroidNotifications(_api.register_android_plugin(
                "net.yonderbot.app",
                "YonderNotificationsPlugin",
            )?));

            #[cfg(target_os = "ios")]
            ios::listen(app);

            #[cfg(target_os = "macos")]
            macos::listen(app);

            #[cfg(all(desktop, not(target_os = "macos")))]
            {
                use tauri_plugin_notification::NotificationExt;
                let app = app.clone();
                app.notification().on_action({
                    let app = app.clone();
                    move |action| {
                        if action.action_id() == "tap" {
                            if let Some(target) = action
                                .notification()
                                .and_then(|notification| notification.extra().get("yonderTarget"))
                            {
                                *PENDING_OPEN.lock().expect("notification tap lock") =
                                    Some(target.clone());
                                notify_open(&app);
                            }
                        }
                    }
                })?;
            }

            Ok(())
        })
        .build()
}

/// Canonical desktop notification bridge structs mirroring `@yonder/protocol/notifications/bridge.ts`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeNotificationTarget {
    pub notification_id: String,
    pub conversation_id: String,
    pub message_id: String,
    #[serde(default)]
    pub item_id: Option<String>,
    #[serde(default)]
    pub recipient_member_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeNotificationBot {
    pub sender_id: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeNotificationPayload {
    pub title: String,
    pub body: String,
    pub target: NativeNotificationTarget,
    pub sound: bool,
    #[serde(default)]
    pub bot: Option<NativeNotificationBot>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    const GOLDEN_FIXTURES: &str =
        include_str!("../../../../packages/protocol/src/notifications/bridge.fixtures.json");

    #[test]
    fn golden_protocol_fixtures_deserialize_strictly() {
        let fixtures: BTreeMap<String, NativeNotificationPayload> =
            serde_json::from_str(GOLDEN_FIXTURES)
                .expect("bridge.fixtures.json must match NativeNotificationPayload contract");
        let full = fixtures
            .get("desktopBotMessage")
            .expect("desktopBotMessage fixture present");
        assert_eq!(full.target.notification_id, "ntf_01J00000000000000000000001");
        assert_eq!(
            full.bot.as_ref().and_then(|b| b.avatar_url.as_deref()),
            Some("/media/bot-avatar.png")
        );
        let minimal = fixtures
            .get("desktopMinimal")
            .expect("desktopMinimal fixture present");
        assert!(minimal.bot.is_none());
        assert!(!minimal.sound);
    }

    #[test]
    fn rejects_drifted_or_renamed_fields() {
        // Models past TS/Rust/ObjC++ drift where fields like senderAvatarUrl or taskIcon diverged.
        let renamed_avatar = GOLDEN_FIXTURES.replace("\"avatarUrl\"", "\"senderAvatarUrl\"");
        assert!(
            serde_json::from_str::<BTreeMap<String, NativeNotificationPayload>>(&renamed_avatar)
                .is_err(),
            "renamed avatarUrl -> senderAvatarUrl must fail strict deserialization"
        );

        let extra_task_icon =
            GOLDEN_FIXTURES.replace("\"sound\": true,", "\"sound\": true, \"taskIcon\": \"bell\",");
        assert!(
            serde_json::from_str::<BTreeMap<String, NativeNotificationPayload>>(&extra_task_icon)
                .is_err(),
            "undeclared taskIcon field must fail strict deserialization"
        );
    }
}

