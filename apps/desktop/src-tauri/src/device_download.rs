#[cfg(mobile)]
use tauri::Manager;
use tauri::{plugin::TauriPlugin, AppHandle, Runtime, Url};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

#[cfg(target_os = "android")]
struct AndroidShare<R: Runtime>(tauri::plugin::PluginHandle<R>);

fn download_url(url: &str) -> Result<Url, &'static str> {
    let invalid = "Expected a public Yonder device download URL.";
    let url = Url::parse(url).map_err(|_| invalid)?;
    if url.scheme() != "https"
        || !matches!(url.host_str(), Some("yonderbot.net" | "yonder.zethai.cn"))
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/download"
        || url.fragment().is_some()
    {
        return Err(invalid);
    }

    let mut connect_device = false;
    for (name, value) in url.query_pairs() {
        match (name.as_ref(), value.as_ref()) {
            ("connect-device", "1") if !connect_device => connect_device = true,
            ("platform", "macos" | "windows" | "android" | "ios") => {}
            _ => return Err(invalid),
        }
    }
    connect_device.then_some(url).ok_or(invalid)
}

// Only the opener accepts installers. The clipboard and share sheet keep their
// narrower connect-device link contract. Both manifests are bumped in release.yml.
fn open_url(url: &str) -> Result<String, &'static str> {
    const DESKTOP: &str = concat!(
        "https://dl.zethai.cn/desktop/",
        env!("CARGO_PKG_VERSION"),
        "/Yonder_",
        env!("CARGO_PKG_VERSION")
    );
    if matches!(
        url.strip_prefix(DESKTOP),
        Some("_aarch64.dmg" | "_x64-setup.exe")
    ) || matches!(
        url,
        "https://dl.zethai.cn/android/yonder-android.apk"
            | "https://testflight.apple.com/join/8C5Y9KHQ"
            | "https://apps.apple.com/app/testflight/id899247664"
    ) || url
        .strip_prefix("https://apps.apple.com/")
        .and_then(|path| path.strip_suffix("/app/id6829804055"))
        .is_some_and(|region| region.len() == 2 && region.bytes().all(|c| c.is_ascii_lowercase()))
    {
        return Ok(url.to_owned());
    }
    download_url(url).map(|url| url.to_string())
}

#[tauri::command]
async fn open<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    app.opener()
        .open_url(open_url(&url)?, None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn copy<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    app.clipboard()
        .write_text(download_url(&url)?.to_string())
        .map_err(|error| error.to_string())
}

#[cfg(mobile)]
#[tauri::command]
async fn share<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    show_sheet(app, download_url(&url)?.to_string(), true).await
}

#[cfg(mobile)]
#[tauri::command]
async fn share_text<R: Runtime>(app: AppHandle<R>, text: String) -> Result<(), String> {
    // Stay below the Android Binder transaction limit, including UTF-16 expansion.
    if text.trim().is_empty() || text.contains('\0') || text.len() > 256 * 1024 {
        return Err("Invalid share text".into());
    }
    show_sheet(app, text, false).await
}

#[cfg(mobile)]
pub fn system_share<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("yonder-system-share")
        .invoke_handler(tauri::generate_handler![share_text])
        .build()
}

// Returning Ok means handoff only. The user can still cancel without sending.
#[cfg(mobile)]
async fn show_sheet<R: Runtime>(
    app: AppHandle<R>,
    text: String,
    as_url: bool,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    let _ = as_url;

    #[cfg(target_os = "android")]
    return app
        .state::<AndroidShare<R>>()
        .0
        .run_mobile_plugin_async("share", serde_json::json!({ "text": text }))
        .await
        .map_err(|error| error.to_string());

    #[cfg(target_os = "ios")]
    {
        use std::ffi::{c_char, c_void, CString};
        extern "C" {
            fn yonder_ios_share_sheet(
                webview: *mut c_void,
                text: *const c_char,
                as_url: bool,
            ) -> bool;
        }

        let text = CString::new(text).map_err(|error| error.to_string())?;
        let (send, mut receive) = tauri::async_runtime::channel(1);
        app.get_webview_window("main")
            .ok_or("The Yonder window is not available.")?
            .with_webview(move |webview| {
                // with_webview supplies a live WKWebView on the UI thread.
                let shown =
                    unsafe { yonder_ios_share_sheet(webview.inner(), text.as_ptr(), as_url) };
                let _ = send.try_send(shown);
            })
            .map_err(|error| error.to_string())?;
        if receive.recv().await == Some(true) {
            return Ok(());
        }
        Err("The system share sheet could not be opened.".into())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("yonder-device-download");
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![open, copy]);
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![open, copy, share]);
    #[cfg(target_os = "android")]
    let builder = builder.setup(|app, api| {
        app.manage(AndroidShare(api.register_android_plugin(
            "net.yonderbot.app",
            "YonderDeviceDownloadPlugin",
        )?));
        Ok(())
    });
    builder.build()
}

#[cfg(test)]
mod tests {
    use super::{download_url, open_url};

    #[test]
    fn only_open_accepts_the_installers_from_the_release_catalog() {
        let version = env!("CARGO_PKG_VERSION");
        let desktop = format!("https://dl.zethai.cn/desktop/{version}/Yonder_{version}");
        for url in [
            &format!("{desktop}_aarch64.dmg"),
            &format!("{desktop}_x64-setup.exe"),
            "https://dl.zethai.cn/android/yonder-android.apk",
            "https://testflight.apple.com/join/8C5Y9KHQ",
            "https://apps.apple.com/app/testflight/id899247664",
            "https://apps.apple.com/cn/app/id6829804055",
        ] {
            assert_eq!(open_url(url).unwrap(), url);
            assert!(download_url(url).is_err());
        }
        for url in [
            &format!("{desktop}_aarch64.dmg?redirect=1"),
            &format!("{desktop}_x64-setup.exe.bak"),
            "https://dl.zethai.cn/desktop/0.1/Yonder_0.2_aarch64.dmg",
            "https://dl.zethai.cn.evil.invalid/android/yonder-android.apk",
            "https://dl.zethai.cn/android/yonder-android.apk#fragment",
            "https://testflight.apple.com/join/AbcD1234",
            "https://apps.apple.com/app/testflight/id899247664?redirect=1",
            "https://apps.apple.com/us/app/id1",
            "https://apps.apple.com/@a/app/id6829804055",
        ] {
            assert!(open_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn share_and_copy_only_accept_public_device_download_urls() {
        for url in [
            "https://yonderbot.net/download?connect-device=1&platform=android",
            "https://yonder.zethai.cn/download?connect-device=1",
            "https://yonder.zethai.cn/download?connect-device=1&platform=macos&platform=windows",
        ] {
            assert_eq!(download_url(url).unwrap().as_str(), url);
            assert_eq!(open_url(url).unwrap(), url);
        }
        for url in [
            "https://yonderbot.net.evil.invalid/download?connect-device=1",
            "https://yonderbot.net/download?connect-device=1&token=secret",
            "http://yonder.zethai.cn/download?connect-device=1",
            "https://yonder.zethai.cn.evil.invalid/download?connect-device=1",
            "https://token@yonder.zethai.cn/download?connect-device=1",
            "https://yonder.zethai.cn:8080/download?connect-device=1",
            "https://yonder.zethai.cn/sign-in?connect-device=1",
            "https://yonder.zethai.cn/download?connect-device=1#secret",
            "https://yonder.zethai.cn/download?platform=macos",
            "https://yonder.zethai.cn/download?connect-device=1&connect-device=0",
            "https://yonder.zethai.cn/download?connect-device=1&platform=unknown",
            "https://yonder.zethai.cn/download?connect-device=1&token=secret",
        ] {
            assert!(download_url(url).is_err(), "{url}");
        }
    }
}
