use super::{commands::Reply, Source};
use serde_json::{Map, Value};
use std::ffi::{c_char, c_void};

extern "C" {
    fn yonder_apple_music_status(prompt: bool, start: bool) -> i32;
    #[cfg(target_os = "macos")]
    fn yonder_apple_mail_status(prompt: bool, start: bool) -> i32;

    pub(super) fn yonder_apple_music_read(context: *mut c_void, reply: Reply);
    #[cfg(target_os = "macos")]
    pub(super) fn yonder_apple_mail_execute(
        read: bool,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
    pub(super) fn yonder_apple_music_write(
        operation: *const c_char,
        args: *const c_char,
        context: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
    #[cfg(target_os = "macos")]
    pub(super) fn yonder_apple_mail_write(
        operation: *const c_char,
        args: *const c_char,
        context: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
}

pub(super) fn status(source: Source, prompt: bool, start: bool) -> i32 {
    unsafe {
        match source {
            Source::AppleMusic | Source::AppleMusicWrite => {
                yonder_apple_music_status(prompt, start)
            }
            #[cfg(target_os = "macos")]
            Source::AppleMail | Source::AppleMailWrite => yonder_apple_mail_status(prompt, start),
            _ => unreachable!(),
        }
    }
}

pub(super) fn valid_mail_id(value: &str) -> bool {
    value.bytes().all(|byte| byte.is_ascii_digit())
        && value
            .parse::<i32>()
            .is_ok_and(|id| id > 0 && id.to_string() == value)
}

pub(super) fn valid_write_args(source: Source, operation: &str, args: &Map<String, Value>) -> bool {
    let hash = args
        .get("expectedHash")
        .and_then(Value::as_str)
        .is_some_and(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        });
    if !hash {
        return false;
    }
    match source {
        Source::AppleMailWrite if operation == "apple_mail_reply_draft" => {
            args.len() == 3
                && args
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(valid_mail_id)
                && args
                    .get("content")
                    .and_then(Value::as_str)
                    .is_some_and(|body| {
                        !body.trim().is_empty()
                            && body.encode_utf16().count() <= 800
                            && body.lines().count() <= 12
                            && !body.chars().any(|c| c.is_control() && c != '\n')
                    })
        }
        Source::AppleMailWrite => {
            args.len() == 4
                && args
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(valid_mail_id)
                && matches!(
                    args.get("field").and_then(Value::as_str),
                    Some("read" | "flagged")
                )
                && args.get("value").is_some_and(Value::is_boolean)
        }
        Source::AppleMusicWrite => match args.get("action").and_then(Value::as_str) {
            Some("play" | "pause") => args.len() == 2,
            Some("seek") => {
                args.len() == 3
                    && args
                        .get("seconds")
                        .and_then(Value::as_u64)
                        .is_some_and(|s| s <= 86400)
            }
            _ => false,
        },
        _ => false,
    }
}
