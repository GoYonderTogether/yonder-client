use super::commands::Reply;
use serde_json::{Map, Value};
use std::ffi::{c_char, c_void};

extern "C" {
    pub(super) fn yonder_apple_reminders_execute(
        read: bool,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );

    pub(super) fn yonder_apple_reminders_write(
        operation: *const c_char,
        args: *const c_char,
        context: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
}

pub(super) fn valid_write_args(name: &str, args: &Map<String, Value>) -> bool {
    let text = |key: &str, max: usize, multiline: bool| {
        args.get(key).and_then(Value::as_str).is_some_and(|value| {
            !value.trim().is_empty()
                && value.encode_utf16().count() <= max
                && !value
                    .chars()
                    .any(|c| c.is_control() && !(multiline && c == '\n'))
        })
    };
    let create = name == "apple_reminders_create";
    if create && !text("title", 120, false) {
        return false;
    }
    if !create
        && (!text("id", 2048, false)
            || !args
                .get("expectedHash")
                .and_then(Value::as_str)
                .is_some_and(|hash| {
                    hash.len() == 64
                        && hash
                            .bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                })
            || !["title", "notes", "dueAt", "completed"]
                .iter()
                .any(|key| args.contains_key(*key)))
    {
        return false;
    }
    args.iter().all(|(key, value)| match key.as_str() {
        "id" | "expectedHash" => !create,
        "title" => text(key, 120, false),
        "notes" => text(key, 400, true),
        "dueAt" => text(key, 35, false),
        "completed" => !create && value.is_boolean(),
        _ => false,
    })
}
