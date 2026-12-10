use std::ffi::{CString, c_char, c_void};
use tauri::{
    Runtime, WebviewWindow,
    plugin::{Builder, TauriPlugin},
};

unsafe extern "C" {
    fn yonder_ios_glass_attach(webview: *mut c_void);
    fn yonder_ios_glass_sync_tab_bar(payload_json: *const c_char);
}

pub fn attach<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.with_webview(|webview| unsafe { yonder_ios_glass_attach(webview.inner()) });
}

#[tauri::command]
fn sync_tab_bar(payload: serde_json::Value) {
    if let Ok(json) = serde_json::to_string(&payload) {
        if let Ok(cstr) = CString::new(json) {
            unsafe { yonder_ios_glass_sync_tab_bar(cstr.as_ptr()) };
        }
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("yonder-ios-glass")
        .invoke_handler(tauri::generate_handler![sync_tab_bar])
        .build()
}
