#[cfg(all(wechat_sdk, target_os = "android"))]
use tauri::Manager;
use tauri::{AppHandle, Runtime};

#[tauri::command]
pub(super) async fn auth_app_id<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    #[cfg(not(wechat_sdk))]
    {
        let _ = app;
        None
    }
    #[cfg(all(wechat_sdk, target_os = "android"))]
    {
        app.state::<super::Wechat<R>>()
            .0
            .run_mobile_plugin_async("authAppId", ())
            .await
            .ok()
    }
    #[cfg(all(wechat_sdk, target_os = "ios"))]
    {
        ios::app_id(app).await
    }
}

#[tauri::command]
pub(super) async fn authorize<R: Runtime>(
    app: AppHandle<R>,
    state: String,
) -> Result<String, String> {
    if state.len() != 64 || !state.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid authorization state".into());
    }
    #[cfg(not(wechat_sdk))]
    {
        let _ = app;
        Err("WeChat authorization unavailable".into())
    }
    #[cfg(all(wechat_sdk, target_os = "android"))]
    {
        app.state::<super::Wechat<R>>()
            .0
            .run_mobile_plugin_async("authorize", serde_json::json!({"state":state}))
            .await
            .map_err(|_| "WeChat authorization cancelled".into())
    }
    #[cfg(all(wechat_sdk, target_os = "ios"))]
    {
        ios::authorize(app, state).await
    }
}

#[cfg(all(wechat_sdk, target_os = "ios"))]
mod ios {
    use super::*;
    use std::ffi::{c_char, c_void, CStr, CString};
    use tokio::sync::oneshot::{self, Sender};

    extern "C" {
        fn yonder_wechat_app_id() -> *const c_char;
        fn yonder_wechat_authorize(
            state: *const c_char,
            context: *mut c_void,
            done: extern "C" fn(*mut c_void, *const c_char),
        );
    }

    unsafe fn copy(value: *const c_char) -> Option<String> {
        if value.is_null() {
            return None;
        }
        CStr::from_ptr(value).to_str().ok().map(str::to_owned)
    }

    pub(super) async fn app_id<R: Runtime>(app: AppHandle<R>) -> Option<String> {
        let (tx, rx) = oneshot::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(unsafe { copy(yonder_wechat_app_id()) });
        })
        .ok()?;
        rx.await.ok().flatten()
    }

    extern "C" fn done(context: *mut c_void, code: *const c_char) {
        // Native clears its pending request before calling this exactly once.
        let tx = unsafe { Box::from_raw(context as *mut Sender<Option<String>>) };
        let _ = tx.send(unsafe { copy(code) });
    }

    pub(super) async fn authorize<R: Runtime>(
        app: AppHandle<R>,
        state: String,
    ) -> Result<String, String> {
        let (tx, rx) = oneshot::channel::<Option<String>>();
        let state = CString::new(state).map_err(|_| "Invalid state")?;
        app.run_on_main_thread(move || unsafe {
            yonder_wechat_authorize(state.as_ptr(), Box::into_raw(Box::new(tx)).cast(), done)
        })
        .map_err(|_| "WeChat authorization unavailable")?;
        rx.await
            .ok()
            .flatten()
            .ok_or_else(|| "WeChat authorization cancelled".into())
    }
}
