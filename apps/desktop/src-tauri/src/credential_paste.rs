use std::ffi::c_void;
use tauri::WebviewWindow;

unsafe extern "C" {
    fn yonder_paste_credential(webview: *mut c_void);
}

#[tauri::command]
pub async fn paste_connector_credential(window: WebviewWindow) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("main_window_required");
    }
    window
        .with_webview(|view| {
            // with_webview supplies a live WKWebView on the main thread.
            unsafe { yonder_paste_credential(view.inner()) }
        })
        .map_err(|_| "editor_unavailable")
}
