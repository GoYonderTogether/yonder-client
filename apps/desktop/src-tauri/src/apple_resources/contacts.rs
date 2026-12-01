use super::blocking;
use super::commands::{result_reply, Reply};
use serde_json::Value;
use std::ffi::{c_char, c_void, CString};
use tauri::async_runtime;

extern "C" {
    fn yonder_apple_contacts_execute(
        read: bool,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
}

pub(super) async fn execute(read: bool, args: Value) -> Result<Value, String> {
    blocking(move || {
        let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
        let (sender, mut receiver) = async_runtime::channel(1);
        let context = Box::into_raw(Box::new(sender)).cast();
        unsafe { yonder_apple_contacts_execute(read, args.as_ptr(), context, result_reply) };
        receiver.try_recv().map_err(|_| "read_failed")?
    })
    .await
}

pub(super) fn valid_write_args(name: &str, args: &serde_json::Map<String, Value>) -> bool {
    let text = |key: &str, max: usize, empty: bool| {
        args.get(key).and_then(Value::as_str).is_some_and(|value| {
            (empty || !value.trim().is_empty())
                && value.encode_utf16().count() <= max
                && !value.chars().any(char::is_control)
        })
    };
    let patch = ["givenName", "familyName", "organization"];
    let id_and_version = text("id", 2048, false)
        && args
            .get("expectedHash")
            .and_then(Value::as_str)
            .is_some_and(|value| {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            });
    match name {
        "apple_contacts_create" => {
            patch.iter().any(|key| text(key, 120, false))
                && args.keys().all(|key| match key.as_str() {
                    "givenName" | "familyName" | "organization" => text(key, 120, true),
                    "phone" => text(key, 80, false),
                    "email" => text(key, 200, false),
                    _ => false,
                })
        }
        "apple_contacts_update" => {
            id_and_version
                && patch.iter().any(|key| args.contains_key(*key))
                && args.keys().all(|key| {
                    key == "id"
                        || key == "expectedHash"
                        || (patch.contains(&key.as_str()) && text(key, 120, false))
                })
        }
        "apple_contacts_label" => {
            id_and_version
                && args.len() == 4
                && text("phone", 200, false)
                && text("label", 80, false)
        }
        _ => false,
    }
}

extern "C" {
    pub(super) fn yonder_apple_contacts_write(
        operation: *const c_char,
        args: *const c_char,
        context: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
}
