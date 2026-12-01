use super::commands::{expired, native_error, Reply};
use serde_json::Value;
use std::ffi::{c_char, c_void, CString};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::async_runtime;

type AllowsWrite = extern "C" fn(*mut c_void) -> bool;
pub(super) type NativeWrite =
    unsafe extern "C" fn(*const c_char, *const c_char, *mut c_void, AllowsWrite, Reply);

struct WriteContext {
    cancelled: Arc<AtomicBool>,
    expires_at_ms: u64,
    sender: async_runtime::Sender<Result<Value, String>>,
}

pub(super) async fn run(
    native: NativeWrite,
    name: &str,
    args: Value,
    cancelled: Arc<AtomicBool>,
    expires_at_ms: u64,
) -> Result<Value, String> {
    extern "C" fn allowed(context: *mut c_void) -> bool {
        let state = unsafe { &*context.cast::<WriteContext>() };
        !state.cancelled.load(Ordering::SeqCst) && !expired(state.expires_at_ms)
    }
    extern "C" fn reply(context: *mut c_void, status: i32, bytes: *const u8, length: usize) {
        let state = unsafe { Box::from_raw(context.cast::<WriteContext>()) };
        let result = if status == 0 && !bytes.is_null() && length <= 16_000 {
            serde_json::from_slice(unsafe { std::slice::from_raw_parts(bytes, length) })
                .map_err(|_| "read_failed".into())
        } else {
            Err(native_error(status).into())
        };
        let _ = state.sender.try_send(result);
    }
    let name = CString::new(name).map_err(|_| "operation_failed")?;
    let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
    let (sender, mut receiver) = async_runtime::channel(1);
    let state = Box::into_raw(Box::new(WriteContext {
        cancelled,
        expires_at_ms,
        sender,
    }))
    .cast();
    unsafe { native(name.as_ptr(), args.as_ptr(), state, allowed, reply) };
    receiver.recv().await.ok_or("read_failed")?
}
