//! The system picker is the only way to create a stream. Frames stay in memory,
//! while active recordings stream straight to a private H.264 MP4 on disk via AVAssetWriter
//! so background throttling and long recordings never drop frames or blow up WebView memory.
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CString};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{
    async_runtime::{channel, Sender},
    ipc::Response,
    Runtime, WebviewWindow,
};

type Receipt = Result<Vec<u8>, String>;
type StopReceipt = Result<(u64, u64), String>;
type Callback = extern "C" fn(*mut c_void, i32, *const u8, usize);
type RecordStopCallback = extern "C" fn(*mut c_void, i32, u64, u64);

extern "C" {
    fn yonder_screen_open(id: *const c_char, ctx: *mut c_void, reply: Callback);
    fn yonder_screen_frame(id: *const c_char, ctx: *mut c_void, reply: Callback);
    fn yonder_screen_close(id: *const c_char);
    fn yonder_screen_record_start(id: *const c_char, path: *const c_char) -> bool;
    fn yonder_screen_record_stop(id: *const c_char, ctx: *mut c_void, reply: RecordStopCallback);
    fn yonder_screen_set_auto_capture(id: *const c_char, enabled: bool) -> bool;
    fn yonder_screen_auto_frame(id: *const c_char, ctx: *mut c_void, reply: Callback);
}

#[derive(Default)]
struct ClipRegistry {
    active_paths: HashMap<String, PathBuf>,
    ready_clips: HashMap<String, PathBuf>,
}

fn registry() -> &'static Mutex<ClipRegistry> {
    static REG: OnceLock<Mutex<ClipRegistry>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(ClipRegistry::default()))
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

extern "C" fn complete_record_stop(
    ctx: *mut c_void,
    status: i32,
    duration_ms: u64,
    byte_length: u64,
) {
    let sender = unsafe { Box::from_raw(ctx.cast::<Sender<StopReceipt>>()) };
    let result = match status {
        0 if byte_length > 0 => Ok((duration_ms.max(1), byte_length)),
        3 => Err("screen_unsupported".into()),
        _ => Err("screen_unavailable".into()),
    };
    let _ = sender.try_send(result);
}

fn key<R: Runtime>(window: &WebviewWindow<R>, token: String) -> Result<CString, String> {
    super::main_window(window)?;
    valid_token(&token)?;
    CString::new(token).map_err(|_| "screen_invalid".into())
}

fn valid_token(token: &str) -> Result<(), String> {
    if token.len() != 36 || !token.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("screen_invalid".into());
    }
    Ok(())
}

async fn read<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
    mode: u8,
) -> Result<Response, String> {
    let id = key(&window, token)?;
    let (sender, mut receiver) = channel::<Receipt>(1);
    window
        .run_on_main_thread(move || unsafe {
            let ctx = Box::into_raw(Box::new(sender)).cast();
            match mode {
                0 => yonder_screen_open(id.as_ptr(), ctx, complete),
                1 => yonder_screen_frame(id.as_ptr(), ctx, complete),
                _ => yonder_screen_auto_frame(id.as_ptr(), ctx, complete),
            }
        })
        .map_err(|_| "screen_unavailable")?;
    receiver
        .recv()
        .await
        .ok_or("screen_unavailable")?
        .map(Response::new)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoppedScreenClip {
    clip_token: String,
    duration_ms: u64,
    byte_length: u64,
    content_type: &'static str,
}

#[tauri::command]
pub(crate) async fn screen_open<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<Response, String> {
    read(window, token, 0).await
}
#[tauri::command]
pub(crate) async fn screen_frame<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<Response, String> {
    read(window, token, 1).await
}
#[tauri::command]
pub(crate) async fn screen_auto_frame<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<Response, String> {
    read(window, token, 2).await
}
#[tauri::command]
pub(crate) async fn screen_set_auto_capture<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
    enabled: bool,
) -> Result<bool, String> {
    let id = key(&window, token)?;
    let (sender, mut receiver) = channel::<bool>(1);
    window
        .run_on_main_thread(move || unsafe {
            let ok = yonder_screen_set_auto_capture(id.as_ptr(), enabled);
            let _ = sender.try_send(ok);
        })
        .map_err(|_| "screen_unavailable")?;
    receiver
        .recv()
        .await
        .ok_or_else(|| "screen_unavailable".into())
}
#[tauri::command]
pub(crate) async fn screen_record_start<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<bool, String> {
    let id = key(&window, token.clone())?;
    let dir = std::env::temp_dir().join("yonder-screen-clips");
    std::fs::create_dir_all(&dir).map_err(|_| "screen_unavailable")?;
    let path = dir.join(format!("{token}.mp4"));
    let _ = std::fs::remove_file(&path);
    let path_c = CString::new(path.to_string_lossy().as_bytes()).map_err(|_| "screen_invalid")?;
    let (sender, mut receiver) = channel::<bool>(1);
    window
        .run_on_main_thread(move || unsafe {
            let ok = yonder_screen_record_start(id.as_ptr(), path_c.as_ptr());
            let _ = sender.try_send(ok);
        })
        .map_err(|_| "screen_unavailable")?;
    let started = receiver.recv().await.unwrap_or(false);
    if started {
        registry()
            .lock()
            .map_err(|_| "screen_unavailable")?
            .active_paths
            .insert(token, path);
    }
    Ok(started)
}
#[tauri::command]
pub(crate) async fn screen_record_stop<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<StoppedScreenClip, String> {
    let id = key(&window, token.clone())?;
    let path = registry()
        .lock()
        .map_err(|_| "screen_unavailable")?
        .active_paths
        .remove(&token)
        .ok_or("screen_unavailable")?;
    let (sender, mut receiver) = channel::<StopReceipt>(1);
    window
        .run_on_main_thread(move || unsafe {
            let ctx = Box::into_raw(Box::new(sender)).cast();
            yonder_screen_record_stop(id.as_ptr(), ctx, complete_record_stop);
        })
        .map_err(|_| "screen_unavailable")?;
    let (duration_ms, byte_length) = receiver.recv().await.ok_or("screen_unavailable")??;
    registry()
        .lock()
        .map_err(|_| "screen_unavailable")?
        .ready_clips
        .insert(token.clone(), path);
    Ok(StoppedScreenClip {
        clip_token: token,
        duration_ms,
        byte_length,
        content_type: "video/mp4",
    })
}
#[tauri::command]
pub(crate) async fn screen_record_read<R: Runtime>(
    window: WebviewWindow<R>,
    clip_token: String,
) -> Result<Response, String> {
    super::main_window(&window)?;
    valid_token(&clip_token)?;
    let path = registry()
        .lock()
        .map_err(|_| "screen_unavailable")?
        .ready_clips
        .get(&clip_token)
        .cloned()
        .ok_or("screen_unavailable")?;
    let bytes = std::fs::read(&path).map_err(|_| "screen_unavailable")?;
    Ok(Response::new(bytes))
}
#[tauri::command]
pub(crate) async fn screen_record_discard<R: Runtime>(
    window: WebviewWindow<R>,
    clip_token: String,
) -> Result<(), String> {
    super::main_window(&window)?;
    valid_token(&clip_token)?;
    if let Ok(mut reg) = registry().lock() {
        if let Some(path) = reg.ready_clips.remove(&clip_token) {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn screen_close<R: Runtime>(
    window: WebviewWindow<R>,
    token: String,
) -> Result<(), String> {
    let id = key(&window, token.clone())?;
    if let Ok(mut reg) = registry().lock() {
        if let Some(path) = reg.active_paths.remove(&token) {
            let _ = std::fs::remove_file(path);
        }
    }
    window
        .run_on_main_thread(move || unsafe { yonder_screen_close(id.as_ptr()) })
        .map_err(|_| "screen_unavailable".into())
}
