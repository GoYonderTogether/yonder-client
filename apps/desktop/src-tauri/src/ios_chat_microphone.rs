use std::ffi::c_void;
use tauri::{async_runtime, ipc::Response, Runtime, WebviewWindow};

extern "C" {
    fn yonder_ios_chat_haptics(active: bool);
    fn yonder_ios_chat_pcm(
        session: u32,
        action: u32,
        context: *mut c_void,
        copy: unsafe extern "C" fn(*mut c_void, *const u8, usize),
    ) -> i32;
    fn yonder_ios_prepare_chat_microphone(
        context: *mut c_void,
        complete: extern "C" fn(*mut c_void),
    );
}

// A single outstanding read bounds IPC work. Objective-C owns the audio queue
// and only lends the buffer for the duration of this synchronous FFI call.
#[tauri::command]
pub async fn ios_chat_pcm<R: Runtime>(
    window: WebviewWindow<R>,
    session: u32,
    action: String,
) -> Result<Response, &'static str> {
    if window.label() != "main" {
        return Err("window_not_allowed");
    }
    let operation = match action.as_str() {
        "start" => 0,
        "read" => 1,
        "finish" => 2,
        "cancel" => 3,
        _ => return Err("unknown_capture_operation"),
    };
    unsafe extern "C" fn copy(context: *mut c_void, bytes: *const u8, length: usize) {
        let data = &mut *context.cast::<Vec<u8>>();
        data.extend_from_slice(std::slice::from_raw_parts(bytes, length));
    }
    let (sender, mut receiver) = async_runtime::channel(1);
    window
        .run_on_main_thread(move || {
            let mut audio = Vec::<u8>::new();
            let result =
                unsafe { yonder_ios_chat_pcm(session, operation, (&raw mut audio).cast(), copy) };
            let _ = sender.try_send(match result {
                0 => Ok(audio),
                2 => Err("microphone_permission_denied"),
                3 => Err("capture_unavailable"),
                _ => Err("capture_interrupted"),
            });
        })
        .map_err(|_| "main_thread_unavailable")?;
    let data = receiver.recv().await.ok_or("capture_interrupted")??;
    Ok(Response::new(data))
}

#[tauri::command]
pub async fn prepare_chat_microphone<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("window_not_allowed");
    }

    extern "C" fn complete(context: *mut c_void) {
        let sender = unsafe { Box::from_raw(context.cast::<async_runtime::Sender<()>>()) };
        let _ = sender.try_send(());
    }

    let (sender, mut receiver) = async_runtime::channel(1);
    window
        .run_on_main_thread(move || unsafe {
            yonder_ios_prepare_chat_microphone(Box::into_raw(Box::new(sender)).cast(), complete);
        })
        .map_err(|_| "main_thread_unavailable")?;
    receiver.recv().await.ok_or("microphone_request_failed")
}

#[tauri::command]
pub fn chat_recording_haptics<R: Runtime>(
    window: WebviewWindow<R>,
    active: bool,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("window_not_allowed");
    }
    window
        .run_on_main_thread(move || unsafe { yonder_ios_chat_haptics(active) })
        .map_err(|_| "main_thread_unavailable")
}
