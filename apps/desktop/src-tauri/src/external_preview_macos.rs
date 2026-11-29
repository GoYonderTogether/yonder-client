use std::ffi::{c_char, c_void, CStr};

use tauri::{AppHandle, Manager, Url, WebviewWindow};
use wry::{WebView, WebViewExtMacOS};

use super::{emit_status, main_navigation, parse_website};

type Check = extern "C" fn(*mut c_void, *const c_char, bool) -> bool;
type Failure = extern "C" fn(*mut c_void, *const c_char);
type Free = extern "C" fn(*mut c_void);

extern "C" {
    fn yonder_set_preview_navigation(
        view: *mut c_void,
        context: *mut c_void,
        check: Option<Check>,
        failure: Option<Failure>,
        free_context: Free,
    );
    fn yonder_remove_preview_navigation(view: *mut c_void);
}

struct Primary {
    app: AppHandle,
    dev_url: Option<Url>,
}

struct Child {
    app: AppHandle,
    request_id: u64,
    original_url: String,
}

fn free<T>(context: *mut c_void) {
    // The matching install passed an owned Box of this type to the WK delegate.
    drop(unsafe { Box::from_raw(context.cast::<T>()) });
}

extern "C" fn free_primary(context: *mut c_void) {
    free::<Primary>(context);
}

extern "C" fn free_child(context: *mut c_void) {
    free::<Child>(context);
}

fn parse_native_url(value: *const c_char) -> Option<Url> {
    if value.is_null() {
        return None;
    }
    // WebKit passes a borrowed UTF-8 C string valid for the duration of this callback.
    let value = unsafe { CStr::from_ptr(value) }.to_str().ok()?;
    Url::parse(value).ok()
}

extern "C" fn check_main(context: *mut c_void, value: *const c_char, main_frame: bool) -> bool {
    if !main_frame {
        // Subframes remain subject to Tauri's CSP, including the WeChat QR flow.
        return true;
    }
    let Some(url) = parse_native_url(value) else {
        return false;
    };
    let primary = unsafe { &*context.cast::<Primary>() };
    main_navigation(&primary.app, &url, "tauri", primary.dev_url.as_ref())
}

extern "C" fn report_failure(context: *mut c_void, value: *const c_char) {
    let child = unsafe { &*context.cast::<Child>() };
    let failed =
        parse_native_url(value).and_then(|url| parse_website(&child.app, url.as_str()).ok());
    emit_status(
        &child.app,
        child.request_id,
        failed.as_ref().map_or(&child.original_url, Url::as_str),
        "failed",
    );
}

pub fn attach_primary(window: &WebviewWindow, dev_url: Option<Url>) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |view| unsafe {
        let context = Box::into_raw(Box::new(Primary { app, dev_url })).cast();
        yonder_set_preview_navigation(view.inner(), context, Some(check_main), None, free_primary);
    })
}

pub fn observe_child(view: &WebView, app: AppHandle, request_id: u64, original_url: String) {
    let context = Box::into_raw(Box::new(Child {
        app,
        request_id,
        original_url,
    }))
    .cast();
    let wk = view.webview();
    // Wry exposes the retained view on the event loop, where the delegate is installed.
    unsafe {
        yonder_set_preview_navigation(
            (&*wk as *const _ as *mut c_void).cast(),
            context,
            None,
            Some(report_failure),
            free_child,
        )
    };
}

pub fn detach_child(view: &WebView) {
    let wk = view.webview();
    unsafe { yonder_remove_preview_navigation((&*wk as *const _ as *mut c_void).cast()) };
}
