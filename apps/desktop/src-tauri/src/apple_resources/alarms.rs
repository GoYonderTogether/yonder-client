use super::commands::{result_reply, Reply};
use serde_json::{Map, Value};
use std::ffi::{c_char, c_void, CString};
use tauri::async_runtime;

extern "C" {
    pub(super) fn yonder_apple_alarms_status() -> i32;
    pub(super) fn yonder_apple_alarms_request(
        context: *mut c_void,
        reply: extern "C" fn(*mut c_void, i32),
    );
    fn yonder_apple_alarms_list(account: *const c_char, context: *mut c_void, reply: Reply);
    fn yonder_apple_clock_read(
        operation: *const c_char,
        account: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
    pub(super) fn yonder_apple_alarms_write(
        operation: *const c_char,
        args: *const c_char,
        context: *mut c_void,
        allowed: extern "C" fn(*mut c_void) -> bool,
        reply: Reply,
    );
}

pub(super) fn valid_write_args(name: &str, args: &Map<String, Value>) -> bool {
    let valid_title = || {
        args.get("title")
            .and_then(Value::as_str)
            .is_some_and(|title| {
                !title.trim().is_empty()
                    && title.encode_utf16().count() <= 120
                    && !title.chars().any(char::is_control)
            })
    };
    match name {
        "apple_alarms_create" => {
            args.len() == 2
                && valid_title()
                && args
                    .get("atMs")
                    .and_then(Value::as_u64)
                    .is_some_and(|time| time <= 8_640_000_000_000_000)
        }
        "apple_timers_create" => {
            args.len() == 2
                && valid_title()
                && args
                    .get("durationSeconds")
                    .and_then(Value::as_u64)
                    .is_some_and(|seconds| (1..=86_400).contains(&seconds))
        }
        "apple_alarms_cancel"
        | "apple_timers_pause"
        | "apple_timers_resume"
        | "apple_timers_cancel" => {
            args.len() == 1
                && args.get("id").and_then(Value::as_str).is_some_and(|id| {
                    id.len() == 36
                        && id.bytes().enumerate().all(|(index, byte)| {
                            if [8, 13, 18, 23].contains(&index) {
                                byte == b'-'
                            } else {
                                byte.is_ascii_hexdigit()
                            }
                        })
                })
        }
        "apple_stopwatch_start"
        | "apple_stopwatch_pause"
        | "apple_stopwatch_resume"
        | "apple_stopwatch_lap"
        | "apple_stopwatch_reset" => args.is_empty(),
        _ => false,
    }
}

pub(super) async fn read(operation: Option<&str>, args: Value) -> Result<Value, String> {
    let account = args["_alarmAccount"].as_str().ok_or("permission_denied")?;
    let account = CString::new(account).map_err(|_| "permission_denied")?;
    let operation = operation
        .map(CString::new)
        .transpose()
        .map_err(|_| "unsupported_file")?;
    let (sender, mut receiver) = async_runtime::channel::<Result<Value, String>>(1);
    let context = Box::into_raw(Box::new(sender)).cast();
    unsafe {
        match operation {
            Some(operation) => {
                yonder_apple_clock_read(operation.as_ptr(), account.as_ptr(), context, result_reply)
            }
            None => yonder_apple_alarms_list(account.as_ptr(), context, result_reply),
        }
    };
    receiver.recv().await.ok_or("read_failed")?
}
