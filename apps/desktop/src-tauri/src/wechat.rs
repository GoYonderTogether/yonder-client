mod auth;
#[cfg(target_os = "android")]
mod pay;
use tauri::{plugin::TauriPlugin, AppHandle, Runtime};

#[cfg(all(wechat_sdk, target_os = "android"))]
use tauri::Manager;
#[cfg(all(wechat_sdk, target_os = "android"))]
struct Wechat<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[tauri::command]
async fn available<R: Runtime>(app: AppHandle<R>) -> bool {
    #[cfg(not(wechat_sdk))]
    {
        let _ = app;
        false
    }
    #[cfg(all(wechat_sdk, target_os = "android"))]
    {
        app.state::<Wechat<R>>()
            .0
            .run_mobile_plugin_async("available", ())
            .await
            .unwrap_or(false)
    }
    #[cfg(all(wechat_sdk, target_os = "ios"))]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let _ = app.run_on_main_thread(move || {
            let _ = tx.send(unsafe { ios::yonder_wechat_available() });
        });
        rx.await.unwrap_or(false)
    }
}

#[cfg(any(wechat_sdk, test))]
fn valid(scene: &str, text: &str, url: Option<&str>) -> bool {
    if !matches!(scene, "session" | "timeline") || text.trim().is_empty() || text.contains('\0') {
        return false;
    }
    match url {
        None => text.len() < 10240,
        Some(link) => {
            text.len() <= 512
                && link.len() <= 1024
                && (link
                    .strip_prefix("https://yonderbot.net/i/")
                    .is_some_and(|code| {
                        !code.is_empty()
                            && code
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
                    })
                    || link
                        .strip_prefix("https://yonderbot.net/s/")
                        .is_some_and(|code| {
                            code.len() == 32
                                && code
                                    .bytes()
                                    .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
                        }))
        }
    }
}

// Success means that OpenSDK accepted the request, never proof of delivery.
#[tauri::command]
async fn share<R: Runtime>(
    app: AppHandle<R>,
    scene: String,
    text: String,
    url: Option<String>,
) -> Result<(), String> {
    #[cfg(not(wechat_sdk))]
    {
        let _ = (app, scene, text, url);
        Err("WeChat sharing is not configured".into())
    }
    #[cfg(wechat_sdk)]
    {
        if !valid(&scene, &text, url.as_deref()) {
            return Err("Invalid WeChat share".into());
        }
        #[cfg(target_os = "android")]
        return app
            .state::<Wechat<R>>()
            .0
            .run_mobile_plugin_async(
                "share",
                serde_json::json!({"scene":scene, "text":text, "url":url}),
            )
            .await
            .map_err(|_| "Cannot open WeChat".into());
        #[cfg(target_os = "ios")]
        return ios::share(app, scene == "timeline", text, url).await;
    }
}

#[cfg(all(wechat_sdk, target_os = "ios"))]
pub mod ios {
    use super::*;
    use std::ffi::{c_char, c_void, CString};
    use tokio::sync::oneshot::{self, Sender};

    extern "C" {
        pub(super) fn yonder_wechat_available() -> bool;
        fn yonder_wechat_send(
            timeline: bool,
            text: *const c_char,
            url: *const c_char,
            context: *mut c_void,
            complete: extern "C" fn(*mut c_void, bool),
        );
        fn yonder_wechat_open(url: *const c_char);
    }

    pub fn open(url: &tauri::Url) {
        if let Ok(value) = CString::new(url.as_str()) {
            unsafe { yonder_wechat_open(value.as_ptr()) };
        }
    }

    extern "C" fn complete(context: *mut c_void, accepted: bool) {
        // The bridge invokes this completion exactly once, including setup failures.
        let tx = unsafe { Box::from_raw(context as *mut Sender<bool>) };
        let _ = tx.send(accepted);
    }

    pub(super) async fn share<R: Runtime>(
        app: AppHandle<R>,
        timeline: bool,
        text: String,
        url: Option<String>,
    ) -> Result<(), String> {
        let text = CString::new(text).map_err(|_| "Invalid text")?;
        let url = CString::new(url.unwrap_or_default()).map_err(|_| "Invalid URL")?;
        let (tx, rx) = oneshot::channel::<bool>();
        app.run_on_main_thread(move || unsafe {
            yonder_wechat_send(
                timeline,
                text.as_ptr(),
                url.as_ptr(),
                Box::into_raw(Box::new(tx)).cast(),
                complete,
            );
        })
        .map_err(|_| "Cannot open WeChat")?;
        if rx.await.unwrap_or(false) {
            Ok(())
        } else {
            Err("Cannot open WeChat".into())
        }
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("yonder-wechat");
    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        available, share, auth::auth_app_id, auth::authorize
    ]);
    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        available, share, auth::auth_app_id, auth::authorize, pay::pay_app_id, pay::pay
    ]);
    #[cfg(all(wechat_sdk, target_os = "android"))]
    let builder = builder.setup(|app, api| {
        app.manage(Wechat(api.register_android_plugin(
            "net.yonderbot.app",
            "YonderWechatPlugin",
        )?));
        Ok(())
    });
    builder.build()
}

#[test]
fn wechat_validates_public_links_before_entering_the_sdk() {
    let url = "https://yonderbot.net/s/abcdef0123456789abcdef0123456789";
    assert!(valid("session", "分享", Some(url)));
    assert!(valid(
        "timeline",
        "邀请",
        Some("https://yonderbot.net/i/test_1")
    ));
    for invalid in [
        format!("{url}?ticket=x"),
        format!("{url}/more"),
        url.replace("abcdef", "ABCDEF"),
        url.replace(".net/", ".net.example/"),
        url[..url.len() - 1].into(),
    ] {
        assert!(!valid("session", "分享", Some(&invalid)));
    }
}
