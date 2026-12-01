use super::commands::Reply;
use serde_json::{Map, Value};
use std::ffi::{c_char, c_void};

extern "C" {
    pub(super) fn yonder_apple_notes_write(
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
                && value.lines().count() <= 12
                && !value
                    .chars()
                    .any(|c| c.is_control() && !(multiline && c == '\n'))
        })
    };
    let has_version = text("id", 2048, false)
        && args
            .get("expectedHash")
            .and_then(Value::as_str)
            .is_some_and(|hash| {
                hash.len() == 64
                    && hash
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            });
    if name == "apple_notes_replace" {
        return args.len() == 4
            && has_version
            && text("oldString", 300, false)
            && args
                .get("newString")
                .and_then(Value::as_str)
                .is_some_and(|text| {
                    text.encode_utf16().count() <= 300 && !text.chars().any(char::is_control)
                });
    }
    if !text("content", 800, true) {
        return false;
    }
    if name == "apple_notes_create" {
        return args.len() == 2 && text("title", 120, false);
    }
    args.len() == 3 && has_version
}
