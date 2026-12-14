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

pub async fn show(
    title: String,
    body: String,
    mut target: Value,
    sound: bool,
) -> Result<bool, String> {
    let identifier = request_identifier(&target).ok_or("notification_invalid_target")?;
    let avatar = take_portrait(&mut target);
    let payload = json!({
        "avatarPng": avatar,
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

// The portrait belongs to presentation only. Never send it back through the click callback.
fn take_portrait(target: &mut Value) -> Option<Value> {
    target.as_object_mut()?.remove("avatarPng")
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
    use super::{open_target, request_identifier, take_portrait};
    use serde_json::json;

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
        let mut payload =
            json!({ "avatarPng": "image", "conversationId": "parent-chat", "itemId": "run-42" });
        assert_eq!(take_portrait(&mut payload), Some(json!("image")));
        assert_eq!(
            payload,
            json!({"conversationId":"parent-chat","itemId":"run-42"})
        );
        assert_eq!(take_portrait(&mut payload), None);
        assert_eq!(request_identifier(&payload).as_deref(), Some("task:run-42"));
        assert_eq!(open_target(payload.to_string().as_bytes()), Some(payload));
    }
}
