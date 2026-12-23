// Version 15 uses the existing connection only to route the request. The native
// adapter must confirm the specific action locally before accessing the extra scope.
use super::commands::{attachment_frame, expired, native_error, Reply};
use super::Source;
use serde_json::{Map, Value};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::async_runtime;

pub(super) const VERSION: u64 = 15;

pub(super) fn supported(id: &str) -> bool {
    (cfg!(target_os = "ios") && id == "apple-files")
        || matches!(
            id,
            "apple-reminders-write" | "apple-music" | "apple-music-write"
        )
        || (cfg!(target_os = "macos") && id == "apple-mail")
}

pub(super) fn valid(source: Source, name: &str, args: &Map<String, Value>) -> bool {
    let text = |key: &str, max: usize| {
        args.get(key).and_then(Value::as_str).is_some_and(|v| {
            !v.trim().is_empty()
                && v.encode_utf16().count() <= max
                && !v.chars().any(char::is_control)
        })
    };
    let page = |key: &str, min: u64, max: u64| {
        args.get(key)
            .and_then(Value::as_u64)
            .is_some_and(|n| (min..=max).contains(&n))
    };
    match (source, name) {
        #[cfg(target_os = "ios")]
        (Source::AppleFiles, "apple_files_list" | "apple_files_read") => {
            let list = name == "apple_files_list";
            args.get("path")
                .and_then(Value::as_str)
                .is_some_and(|path| {
                    path.len() <= 4096
                        && !path.contains('\\')
                        && !path.chars().any(char::is_control)
                        && ((list && path.is_empty())
                            || path.split('/').all(|part| !matches!(part, "" | "." | "..")))
                })
                && args.keys().all(|key| match key.as_str() {
                    "path" => true,
                    "offset" if list => page(key, 0, 5000),
                    "limit" if list => page(key, 1, 50),
                    "query" if list => text(key, 200),
                    _ => false,
                })
        }
        (Source::AppleRemindersWrite, "apple_reminders_create_configured") => {
            if !text("calendar", 200) {
                return false;
            }
            let mut base = args.clone();
            base.remove("calendar");
            if let Some(rule) = base.remove("recurrence") {
                if !base.contains_key("dueAt")
                    || !matches!(
                        rule.as_str(),
                        Some("daily" | "weekly" | "monthly" | "yearly")
                    )
                {
                    return false;
                }
            }
            super::reminders::valid_write_args("apple_reminders_create", &base)
        }
        (Source::AppleMusic, "apple_music_library_current") => args.is_empty(),
        (Source::AppleMusic, "apple_music_library_search") => {
            text("title", 200)
                && args.keys().all(|key| match key.as_str() {
                    "title" => true,
                    "offset" => page(key, 0, 5000),
                    "limit" => page(key, 1, 50),
                    _ => false,
                })
        }
        (Source::AppleMusicWrite, "apple_music_library_play") => {
            args.len() == 2
                && text("id", 64)
                && matches!(
                    args.get("action").and_then(Value::as_str),
                    Some("play" | "next" | "previous")
                )
        }
        #[cfg(target_os = "macos")]
        (Source::AppleMail, "apple_mail_attachments_list" | "apple_mail_attachment_read") => {
            args.get("id")
                .and_then(Value::as_str)
                .is_some_and(super::mac_automation::valid_mail_id)
                && args
                    .get("expectedHash")
                    .and_then(Value::as_str)
                    .is_some_and(|hash| {
                        hash.len() == 64
                            && hash
                                .bytes()
                                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                    })
                && if name == "apple_mail_attachments_list" {
                    args.len() == 2 || (args.len() == 3 && page("offset", 0, 5000))
                } else {
                    args.len() == 3
                        && text("attachmentId", 2048)
                        && args["attachmentId"].as_str().is_some_and(|id| {
                            id.len() <= 2048
                                && id.len() > 65
                                && id.as_bytes()[..64]
                                    .iter()
                                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(b))
                                && id.as_bytes()[64] == b':'
                        })
                }
        }
        _ => false,
    }
}

struct Pending {
    cancelled: Arc<AtomicBool>,
    expires: u64,
    calendar: Mutex<Option<Vec<u8>>>,
    binary: bool,
    sender: async_runtime::Sender<Result<Vec<u8>, String>>,
}

extern "C" fn allowed(ctx: *mut c_void) -> bool {
    let pending = unsafe { &*ctx.cast::<Pending>() };
    !pending.cancelled.load(Ordering::SeqCst) && !expired(pending.expires)
}

extern "C" fn target_allowed(ctx: *mut c_void, calendar: *const c_char) -> bool {
    if !allowed(ctx) {
        return false;
    }
    let pending = unsafe { &*ctx.cast::<Pending>() };
    let Ok(mut target) = pending.calendar.lock() else {
        return false;
    };
    if calendar.is_null() {
        return target.is_none();
    }
    let id = unsafe { CStr::from_ptr(calendar) }.to_bytes();
    !id.is_empty() && target.get_or_insert_with(|| id.to_vec()).as_slice() == id
}

extern "C" fn reply(ctx: *mut c_void, status: i32, bytes: *const u8, length: usize) {
    let pending = unsafe { Box::from_raw(ctx.cast::<Pending>()) };
    let result = if pending.cancelled.load(Ordering::SeqCst) || expired(pending.expires) {
        Err("cancelled".into())
    } else if pending.binary {
        attachment_frame(status, bytes, length)
    } else if status == 0 && !bytes.is_null() && length <= 180_000 {
        Ok(unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec())
    } else {
        Err(native_error(status).into())
    };
    let _ = pending.sender.try_send(result);
}

#[cfg(target_os = "ios")]
pub(super) async fn pick(cancelled: Arc<AtomicBool>) -> Result<Vec<u8>, String> {
    let (sender, mut receiver) = async_runtime::channel(1);
    let ctx = Box::into_raw(Box::new(Pending {
        cancelled,
        expires: u64::MAX,
        calendar: Mutex::new(None),
        binary: false,
        sender,
    }))
    .cast();
    unsafe { yonder_ios_directory_pick(ctx, allowed, reply) };
    receiver.recv().await.ok_or("read_failed")?
}

extern "C" {
    #[cfg(target_os = "ios")]
    fn yonder_ios_directory_pick(
        ctx: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
    #[cfg(target_os = "ios")]
    fn yonder_ios_directory_execute(
        read: bool,
        args: *const c_char,
        bytes: *const u8,
        length: usize,
        ctx: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
    fn yonder_apple_reminders_create_configured(
        args: *const c_char,
        ctx: *mut c_void,
        allowed: extern "C" fn(*mut c_void, *const c_char) -> bool,
        reply: Reply,
    );
    fn yonder_apple_music_library(
        name: *const c_char,
        args: *const c_char,
        ctx: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
    #[cfg(target_os = "macos")]
    fn yonder_apple_mail_attachments(
        name: *const c_char,
        args: *const c_char,
        ctx: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
}

// commands::perform checks the exact live connection, owner and revision, registers
// this cancellation flag with revoke/reset, then rechecks the grant after return.
pub(super) async fn run(
    source: Source,
    name: &str,
    args: Value,
    cancelled: Arc<AtomicBool>,
    expires: u64,
    _selection: Option<Arc<Vec<u8>>>,
) -> Result<Vec<u8>, String> {
    let binary = matches!(name, "apple_mail_attachment_read" | "apple_files_read");
    let action = CString::new(name).map_err(|_| "operation_failed")?;
    let payload = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
    let (sender, mut receiver) = async_runtime::channel(1);
    let pending = Box::new(Pending {
        cancelled,
        expires,
        calendar: Mutex::new(None),
        binary,
        sender,
    });
    // Native copies the arguments before returning and takes ownership of exactly one callback.
    unsafe {
        let ctx = Box::into_raw(pending).cast();
        match source {
            #[cfg(target_os = "ios")]
            Source::AppleFiles => match _selection {
                Some(bytes) => yonder_ios_directory_execute(
                    binary,
                    payload.as_ptr(),
                    bytes.as_ptr(),
                    bytes.len(),
                    ctx,
                    allowed,
                    reply,
                ),
                None => reply(ctx, 1, std::ptr::null(), 0),
            },
            Source::AppleRemindersWrite => yonder_apple_reminders_create_configured(
                payload.as_ptr(),
                ctx,
                target_allowed,
                reply,
            ),
            Source::AppleMusic | Source::AppleMusicWrite => {
                yonder_apple_music_library(action.as_ptr(), payload.as_ptr(), ctx, allowed, reply)
            }
            #[cfg(target_os = "macos")]
            Source::AppleMail => yonder_apple_mail_attachments(
                action.as_ptr(),
                payload.as_ptr(),
                ctx,
                allowed,
                reply,
            ),
            _ => reply(ctx, 4, std::ptr::null(), 0),
        }
    }
    receiver.recv().await.ok_or("read_failed")?
}

#[cfg(test)]
#[path = "confirmed_tests.rs"]
mod tests;
