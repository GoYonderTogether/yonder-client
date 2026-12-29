use std::ffi::{CStr, CString, c_char};
use tauri::{
    Runtime,
    plugin::{Builder, TauriPlugin},
};

unsafe extern "C" {
    fn yonder_ios_share_destination(value: *const c_char) -> bool;
    fn yonder_ios_donate_recipient(owner: *const c_char, conversation: *const c_char);
    fn yonder_ios_keychain_get() -> *mut c_char;
    fn yonder_ios_keychain_set(value: *const c_char) -> bool;
    fn yonder_ios_keychain_free(ptr: *mut c_char);
}

#[tauri::command]
fn get_refresh_token() -> Option<String> {
    let raw = unsafe { yonder_ios_keychain_get() };
    if raw.is_null() {
        return None;
    }
    let value = unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned();
    unsafe { yonder_ios_keychain_free(raw) };
    if value.is_empty() { None } else { Some(value) }
}

#[tauri::command]
fn set_refresh_token(value: Option<String>) -> bool {
    match value {
        Some(token) if !token.is_empty() => match CString::new(token) {
            Ok(cstr) => unsafe { yonder_ios_keychain_set(cstr.as_ptr()) },
            Err(_) => false,
        },
        _ => unsafe { yonder_ios_keychain_set(std::ptr::null()) },
    }
}

#[tauri::command]
fn set_share_destination(value: Option<String>) -> bool {
    match value {
        Some(json) => CString::new(json)
            .is_ok_and(|data| unsafe { yonder_ios_share_destination(data.as_ptr()) }),
        None => unsafe { yonder_ios_share_destination(std::ptr::null()) },
    }
}

#[tauri::command]
fn donate_share_recipient(owner: String, conversation: String) {
    if let (Ok(owner), Ok(conversation)) = (CString::new(owner), CString::new(conversation)) {
        unsafe { yonder_ios_donate_recipient(owner.as_ptr(), conversation.as_ptr()) };
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("yonder-ios-keychain")
        .invoke_handler(tauri::generate_handler![
            get_refresh_token,
            set_refresh_token,
            set_share_destination,
            donate_share_recipient
        ])
        .build()
}
