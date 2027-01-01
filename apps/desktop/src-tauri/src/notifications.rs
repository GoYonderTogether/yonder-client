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

#[cfg(any(target_os = "ios", target_os = "macos"))]
#[path = "notifications_place_search.rs"]
mod place_search;

#[cfg(any(target_os = "ios", target_os = "macos"))]
#[path = "notifications_place.rs"]
pub(crate) mod place;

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

#[cfg(any(target_os = "ios", target_os = "macos"))]
#[tauri::command]
async fn prepare_location() -> Result<(), &'static str> {
    place::prepare_location().await
}

#[cfg(any(target_os = "ios", target_os = "macos"))]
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
async fn set_active_conversation<R: Runtime>(
    app: AppHandle<R>,
    conversation_id: Option<String>,
) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        ios::set_active_conversation(conversation_id.as_deref());
        Ok(())
    }
    #[cfg(target_os = "android")]
    {
        let _: Option<Value> = android_with_payload(
            &app,
            "setActiveConversation",
            serde_json::json!({ "conversationId": conversation_id }),
        )
        .await?;
        Ok(())
    }
    #[cfg(desktop)]
    {
        let _ = (app, conversation_id);
        Ok(())
    }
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
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        macos::show(title, body, target, sound, bot).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        let id = target
            .get("conversationId")
            .and_then(Value::as_str)
            .map(notification_id);
        let builder = app.notification().builder();
        let builder = match id {
            Some(id) => builder.id(id),
            None => builder,
        };
        let is_test = target.get("notificationId").and_then(Value::as_str) == Some("notification-test");
        let builder = if !is_test {
            match cached_bot_avatar(&app, bot.as_ref()).await {
                Some(path) => builder.icon(path),
                None => builder,
            }
        } else {
            builder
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

#[cfg(desktop)]
pub(crate) const DEFAULT_BOT_PORTRAIT: &[u8] =
    include_bytes!("../../../../brand/assets/png/yonder-tile-ink-1024.png");

// Only public, content-addressed Yonder portraits may be requested by the native process.
// No webview credentials, arbitrary URLs, redirects or remote images in the tap payload.
#[cfg(desktop)]
pub(crate) fn avatar_allowed(url: &str) -> bool {
    static URL: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    URL.get_or_init(|| {
        regex::Regex::new(
            r"^https://(?:(?:preview\.)?yonderbot\.net|(?:cdn\.)?yonder\.zethai\.cn)/files/avatars/[a-zA-Z0-9_-]{1,128}/[a-f0-9]{16}\.(?:png|jpg|webp)(?:\?v=[a-f0-9]{12})?$",
        )
        .unwrap()
    })
    .is_match(url)
}

#[cfg(desktop)]
pub(crate) async fn portrait(url: &str) -> Option<Vec<u8>> {
    // Legacy and current classic uploads should use the mask-safe bundled portrait.
    let path = url.split('?').next()?;
    if !avatar_allowed(url)
        || path.ends_with("/9cc9461519bfa928.png")
        || path.ends_with("/83b642d9c7a14146.png")
    {
        return None;
    }
    #[cfg(target_os = "macos")]
    const TIMEOUT_MS: u64 = 400;
    #[cfg(not(target_os = "macos"))]
    const TIMEOUT_MS: u64 = 2500;
    static CLIENT: std::sync::OnceLock<Option<reqwest::Client>> = std::sync::OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_millis(TIMEOUT_MS))
                .build()
                .ok()
        })
        .as_ref()?;
    let mut response = client.get(url).send().await.ok()?.error_for_status().ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 512 * 1024 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

#[cfg(all(desktop, not(target_os = "macos")))]
fn image_extension(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpg"
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        "png"
    }
}

#[cfg(all(desktop, not(target_os = "macos")))]
async fn cached_bot_avatar<R: Runtime>(app: &AppHandle<R>, bot: Option<&Value>) -> Option<String> {
    use sha2::{Digest, Sha256};
    let bot = bot?;
    let custom = match bot
        .get("avatarUrl")
        .and_then(Value::as_str)
        .filter(|url| !url.is_empty())
    {
        Some(url) => portrait(url).await,
        None => None,
    };
    let bytes = custom.as_deref().unwrap_or(DEFAULT_BOT_PORTRAIT);
    let cache_dir = app.path().app_cache_dir().ok()?.join("notification-avatars");
    std::fs::create_dir_all(&cache_dir).ok()?;
    let hash = Sha256::digest(bytes);
    let mut name = String::with_capacity(32 + 5);
    for byte in &hash[..16] {
        use std::fmt::Write;
        let _ = write!(&mut name, "{byte:02x}");
    }
    let path = cache_dir.join(format!("{name}.{}", image_extension(bytes)));
    if !path.exists() {
        std::fs::write(&path, bytes).ok()?;
    }
    path.to_str().map(str::to_owned)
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
    android_with_payload(app, method, ()).await
}

#[cfg(target_os = "android")]
async fn android_with_payload<R: Runtime, T: serde::de::DeserializeOwned>(
    app: &AppHandle<R>,
    method: &str,
    payload: impl serde::Serialize,
) -> Result<T, String> {
    app.state::<AndroidNotifications<R>>()
        .0
        .run_mobile_plugin_async(method, payload)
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
        set_active_conversation,
        push_registration,
        take_open,
        show_desktop,
        dismiss_desktop,
        #[cfg(target_os = "macos")]
        prepare_location,
        #[cfg(target_os = "macos")]
        current_location,
        #[cfg(target_os = "macos")]
        place_search::search_places
    ]);
    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        request_permission,
        permission_status,
        open_settings,
        set_active_conversation,
        push_registration,
        take_open
    ]);
    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        request_permission,
        permission_status,
        open_settings,
        set_badge_count,
        set_active_conversation,
        push_registration,
        take_open,
        prepare_place_reminder,
        schedule_place_reminder,
        place_reminder_pending,
        cancel_place_reminder,
        prepare_location,
        current_location,
        place::location_samples,
        place_search::search_places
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

