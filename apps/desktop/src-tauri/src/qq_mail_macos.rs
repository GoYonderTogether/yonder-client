use std::ffi::{c_char, c_void, CStr, CString};
use tauri::{Manager, WebviewWindow};
use tokio::sync::oneshot;

extern "C" {
    fn yonder_qq_field_place(view: *mut c_void, x: f64, y: f64, w: f64, h: f64);
    fn yonder_qq_field_clear(view: *mut c_void);
    fn yonder_qq_verify(
        view: *mut c_void,
        address: *const c_char,
        search: *const c_char,
        path: *const c_char,
        context: *mut c_void,
        cb: extern "C" fn(*mut c_void, *const c_char),
    );
}

#[tauri::command]
pub fn qq_mail_field_place(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    if window.label() != "main" { return Err("wrong_window".into()); }
    window
        .with_webview(move |view| unsafe { yonder_qq_field_place(view.inner(), x, y, width, height) })
        .map_err(|_| "cannot_place_field".into())
}

#[tauri::command]
pub fn qq_mail_field_clear(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("wrong_window".into()); }
    window
        .with_webview(move |view| unsafe { yonder_qq_field_clear(view.inner()) })
        .map_err(|_| "cannot_clear_field".into())
}

extern "C" fn result(context: *mut c_void, value: *const c_char) {
    let response = unsafe { Box::from_raw(context.cast::<oneshot::Sender<serde_json::Value>>()) };
    let json = if value.is_null() { None } else {
        serde_json::from_slice(unsafe { CStr::from_ptr(value) }.to_bytes()).ok()
    };
    let _ = response.send(json.unwrap_or_else(|| serde_json::json!({"status":"not_verified"})));
}

#[tauri::command]
pub async fn qq_mail_verify(window: WebviewWindow, address: String, search: String) -> Result<serde_json::Value, String> {
    if window.label() != "main" { return Err("wrong_window".into()); }
    let valid = address.split_once('@').is_some_and(|(a, b)| !a.is_empty() && b.contains('.'));
    if !valid || address.len() > 253 || address.chars().any(char::is_whitespace) || search.len() > 255 {
        return Ok(serde_json::json!({"status":"invalid_address"}));
    }
    let address = CString::new(address).map_err(|_| "invalid_address")?;
    let search = CString::new(search).map_err(|_| "invalid_search")?;
    let adapter = window.path().resource_dir().map_err(|_| "missing_adapter")?.join("qq-mail/native_check.py");
    let path = CString::new(adapter.to_string_lossy().as_bytes()).map_err(|_| "missing_adapter")?;
    let (send, receive) = oneshot::channel();
    window.with_webview(move |view| unsafe {
        let context = Box::into_raw(Box::new(send)).cast();
        yonder_qq_verify(view.inner(), address.as_ptr(), search.as_ptr(), path.as_ptr(), context, result);
    }).map_err(|_| "could_not_verify")?;
    receive.await.map_err(|_| "could_not_verify".into())
}
