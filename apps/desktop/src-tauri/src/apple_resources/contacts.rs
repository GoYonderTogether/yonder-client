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
