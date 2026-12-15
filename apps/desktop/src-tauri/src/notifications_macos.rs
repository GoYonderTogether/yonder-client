use super::{notify_open, PENDING_OPEN};
use serde_json::{json, Value};
use std::{
    ffi::{c_char, c_void, CStr},
    sync::OnceLock,
};
use tauri::{async_runtime, AppHandle, Runtime};

type OpenListener = Box<dyn Fn() + Send + Sync>;
static ON_OPEN: OnceLock<OpenListener> = OnceLock::new();

extern "C" {
    fn yonder_macos_install_notifications();
    fn yonder_macos_communication_enabled() -> bool;
    fn yonder_macos_dismiss_notification(payload: *const u8, length: usize);
    fn yonder_macos_show_notification(
        payload: *const u8,
        length: usize,
        context: *mut c_void,
        callback: extern "C" fn(*mut c_void, bool),
    );
}

pub fn listen<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    let _ = ON_OPEN.set(Box::new(move || notify_open(&app)));
    unsafe { yonder_macos_install_notifications() };
}

extern "C" fn show_result(context: *mut c_void, accepted: bool) {
    let sender = unsafe { Box::from_raw(context.cast::<async_runtime::Sender<bool>>()) };
    let _ = sender.try_send(accepted);
}

pub fn dismiss(conversation: &str) {
    // The native method copies the identifier before returning.
    unsafe { yonder_macos_dismiss_notification(conversation.as_ptr(), conversation.len()) };
}

// Only public, content-addressed Yonder portraits may be requested by the native process.
// No webview credentials, arbitrary URLs, redirects or remote images in the tap payload.
fn avatar_allowed(url: &str) -> bool {
    static URL: OnceLock<regex::Regex> = OnceLock::new();
    URL.get_or_init(|| regex::Regex::new(
        r"^https://(?:yonderbot\.net|(?:cdn\.)?yonder\.zethai\.cn)/files/avatars/[a-zA-Z0-9_-]{1,128}/[a-f0-9]{16}\.(?:png|jpg|webp)(?:\?v=[a-f0-9]{12})?$"
    ).unwrap()).is_match(url)
}

async fn portrait(url: &str) -> Option<Vec<u8>> {
    if !avatar_allowed(url) {
        return None;
    }
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_millis(400))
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

async fn communication(target: &Value, bot: Option<&Value>) -> Option<Value> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bot = bot?;
    let sender = target_id(bot, "senderId")?;
    target_id(target, "messageId")?;
    target_id(target, "conversationId")?;
    if target_id(target, "notificationId")? == "notification-test"
        || !unsafe { yonder_macos_communication_enabled() }
    {
        return None;
    }
    let custom = match target_id(bot, "avatarUrl") {
        Some(url) => portrait(url).await,
        None => None,
    };
    let default = include_bytes!(
        "../../../web/src/features/shared/bot-portraits/classic.9cc9461519bfa928.png"
    );
    Some(json!({"sender":sender, "image":STANDARD.encode(custom.as_deref().unwrap_or(default))}))
}

pub async fn show(
    title: String,
    body: String,
    target: Value,
    sound: bool,
    bot: Option<Value>,
) -> Result<bool, String> {
    let identifier = request_identifier(&target).ok_or("notification_invalid_target")?;
    let payload = json!({
        "bot": communication(&target, bot.as_ref()).await,
        "title": title,
        "body": body,
        "sound": sound,
        "identifier": identifier,
        "conversationId": target_id(&target, "conversationId"),
        "target": target.to_string(),
    })
    .to_string();
    let (sender, mut response) = async_runtime::channel(1);
    // The native method copies the payload before returning and consumes the sender once.
    unsafe {
        yonder_macos_show_notification(
            payload.as_ptr(),
            payload.len(),
            Box::into_raw(Box::new(sender)).cast(),
            show_result,
        );
    }
    match response.recv().await {
        Some(true) => Ok(true),
        _ => Err("notification_delivery_failed".into()),
    }
}

fn target_id<'a>(target: &'a Value, field: &str) -> Option<&'a str> {
    target.get(field)?.as_str().filter(|id| !id.is_empty())
}

fn request_identifier(target: &Value) -> Option<String> {
    if let Some(id) = target_id(target, "itemId") {
        Some(format!("task:{id}"))
    } else if let Some(id) = target_id(target, "conversationId") {
        Some(format!("conversation:{id}"))
    } else {
        let id = target_id(target, "notificationId")?;
        Some(format!("notification:{id}"))
    }
}

fn open_target(payload: &[u8]) -> Option<Value> {
    let target = serde_json::from_slice(payload).ok()?;
    target_id(&target, "itemId").or_else(|| target_id(&target, "conversationId"))?;
    Some(target)
}

#[no_mangle]
extern "C" fn yonder_macos_notification_open(payload: *const c_char) {
    if payload.is_null() {
        return;
    }
    let bytes = unsafe { CStr::from_ptr(payload) }.to_bytes();
    if let Some(target) = open_target(bytes) {
        *PENDING_OPEN.lock().expect("notification tap lock") = Some(target);
        if let Some(open) = ON_OPEN.get() {
            open();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{open_target, request_identifier};
    use serde_json::json;

    #[test]
    fn only_yonder_portrait_files_are_downloadable() {
        let avatar =
            "https://yonderbot.net/files/avatars/acc_1/0123456789abcdef.png?v=0123456789ab";
        assert!(super::avatar_allowed(avatar));
        for invalid in [
            avatar.replace("https:", "http:"),
            avatar.replace(".net/", ".net@other.test/"),
            avatar.replace("acc_1", ".."),
            avatar.replace("?v=", "?access_token="),
            avatar.replace("png", "svg"),
        ] {
            assert!(!super::avatar_allowed(&invalid));
        }
    }

    #[test]
    fn notifications_replace_each_conversation_and_open_the_original_target() {
        let first =
            json!({ "conversationId": "task-1", "notificationId": "note-1", "messageId": "msg-1" });
        let next =
            json!({ "conversationId": "task-1", "notificationId": "note-2", "messageId": "msg-2" });
        let standalone = json!({ "conversationId": "", "notificationId": "note-3" });
        assert_eq!(
            request_identifier(&first).as_deref(),
            Some("conversation:task-1")
        );
        assert_eq!(request_identifier(&first), request_identifier(&next));
        assert_eq!(open_target(next.to_string().as_bytes()), Some(next));
        assert_eq!(
            request_identifier(&standalone).as_deref(),
            Some("notification:note-3")
        );
        assert_eq!(open_target(standalone.to_string().as_bytes()), None);
    }

    #[test]
    fn a_task_notification_keeps_the_task_instead_of_opening_its_parent_conversation() {
        let payload = json!({ "conversationId": "parent-chat", "itemId": "run-42", "recipientMemberId": "owner" });
        assert_eq!(request_identifier(&payload).as_deref(), Some("task:run-42"));
        assert_eq!(open_target(payload.to_string().as_bytes()), Some(payload));
    }
}
