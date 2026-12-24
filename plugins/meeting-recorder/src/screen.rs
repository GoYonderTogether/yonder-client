//! The system picker is the only way to create a stream. Frames stay in memory
//! and use the same local webview recorder as other platforms.
use std::ffi::{c_char, c_void, CString};
use tauri::{
    async_runtime::{channel, Sender},
    ipc::Response,
    Runtime, WebviewWindow,
};

type Receipt = Result<Vec<u8>, String>;
type Callback = extern "C" fn(*mut c_void, i32, *const u8, usize);
extern "C" {
    fn yonder_screen_open(id: *const c_char, ctx: *mut c_void, reply: Callback);
    fn yonder_screen_frame(id: *const c_char, ctx: *mut c_void, reply: Callback);
    fn yonder_screen_close(id: *const c_char);
}

extern "C" fn complete(ctx: *mut c_void, status: i32, bytes: *const u8, size: usize) {
    // Native code completes each request once. NSData stays alive for this callback.
    let sender = unsafe { Box::from_raw(ctx.cast::<Sender<Receipt>>()) };
    let result = match status {
        0 if size == 0 => Ok(Vec::new()),
        0 if !bytes.is_null() && size <= 8 * 1024 * 1024 => {
            Ok(unsafe { std::slice::from_raw_parts(bytes, size) }.to_vec())
        }
        1 => Err("screen_cancelled".into()),
        2 => Err("screen_denied".into()),
        3 => Err("screen_unsupported".into()),
        4 => Err("screen_ended".into()),
        _ => Err("screen_unavailable".into()),
    };
    let _ = sender.try_send(result);
}

fn key<R: Runtime>(window: &WebviewWindow<R>, token: String) -> Result<CString, String> {
    super::main_window(window)?;
    if token.len() != 36 || !token.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("screen_invalid".into());
    }
    CString::new(token).map_err(|_| "screen_invalid".into())
}

async fn read<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
    open: bool,
) -> Result<Response, String> {
    let id = key(&window, token)?;
    let (sender, mut receiver) = channel::<Receipt>(1);
    window
        .run_on_main_thread(move || unsafe {
            let ctx = Box::into_raw(Box::new(sender)).cast();
            if open {
                yonder_screen_open(id.as_ptr(), ctx, complete);
            } else {
                yonder_screen_frame(id.as_ptr(), ctx, complete);
            }
        })
        .map_err(|_| "screen_unavailable")?;
    receiver
        .recv()
        .await
        .ok_or("screen_unavailable")?
        .map(Response::new)
}

#[tauri::command]
pub(crate) async fn screen_open<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<Response, String> {
    read(window, token, true).await
}
#[tauri::command]
pub(crate) async fn screen_frame<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<Response, String> {
    read(window, token, false).await
}
#[tauri::command]
pub(crate) async fn screen_close<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<(), String> {
    let id = key(&window, token)?;
    window
        .run_on_main_thread(move || unsafe { yonder_screen_close(id.as_ptr()) })
        .map_err(|_| "screen_unavailable".into())
}
