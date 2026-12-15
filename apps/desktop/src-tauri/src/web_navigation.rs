use tauri::{AppHandle, Manager, Url, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

const MAIN: &str = "main";

pub(crate) fn app_url(url: &Url, scheme: &str, dev_url: Option<&Url>) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let host = if scheme == "tauri" {
        "localhost"
    } else {
        "tauri.localhost"
    };
    (url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none())
        || is_dev_url(url, dev_url)
}

fn is_dev_url(url: &Url, dev_url: Option<&Url>) -> bool {
    dev_url.is_some_and(|dev| url.origin() == dev.origin())
}

pub(crate) fn website(url: &Url, dev_url: Option<&Url>) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            let host = host.trim_end_matches('.');
            !host.ends_with(".localhost")
        })
        && !is_dev_url(url, dev_url)
}

pub(crate) fn app_dev_url(app: &AppHandle) -> Option<Url> {
    if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    }
}

pub(crate) fn parse_website(app: &AppHandle, url: &str) -> Result<Url, String> {
    Url::parse(url)
        .ok()
        .filter(|url| website(url, app_dev_url(app).as_ref()))
        .ok_or_else(|| "Only external HTTP and HTTPS links can be opened".into())
}

// macOS and Windows attach their own preview-aware navigation delegates.
// On shells without a preview, only an explicit link action opens the browser.
// Redirects, drops and scripted navigations cannot replace the app or launch a browser.
#[cfg(not(any(target_os = "macos", windows)))]
pub fn guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("yonder-navigation")
        .on_navigation(|view: &tauri::Webview, url| {
            if view.label() != MAIN {
                return true;
            }
            let app = view.app_handle();
            let scheme = if cfg!(target_os = "android") {
                if app
                    .config()
                    .app
                    .windows
                    .iter()
                    .any(|w| w.label == MAIN && w.use_https_scheme)
                {
                    "https"
                } else {
                    "http"
                }
            } else {
                "tauri"
            };
            app_url(url, scheme, app_dev_url(app).as_ref())
        })
        .build()
}

#[tauri::command]
pub async fn open_external_preview_in_browser(
    window: WebviewWindow,
    url: String,
    in_app: Option<bool>,
) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Web preview is available in the main window".into());
    }
    let app = window.app_handle();
    let url = parse_website(app, &url)?;
    // Safari and Android Custom Tabs can dismiss back to the original, still-mounted page.
    let handler = (cfg!(mobile) && in_app == Some(true)).then_some("inAppBrowser");
    app.opener()
        .open_url(url.as_str(), handler)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_webviews_and_the_app_have_disjoint_navigation() {
        let dev: Url = "http://127.0.0.1:5173/".parse().unwrap();
        for (target, scheme) in [
            ("tauri://localhost/messages/main", "tauri"),
            ("http://tauri.localhost/", "http"),
            ("https://tauri.localhost/messages/one#fragment", "https"),
            ("http://127.0.0.1:5173/messages/main", "tauri"),
        ] {
            let url = target.parse().unwrap();
            assert!(app_url(&url, scheme, Some(&dev)), "{target}");
            assert!(!website(&url, Some(&dev)), "{target}");
        }
        assert!(!app_url(
            &"http://tauri.localhost/".parse().unwrap(),
            "tauri",
            None
        ));
        assert!(!app_url(
            &"http://tauri.localhost/".parse().unwrap(),
            "https",
            None
        ));
        for target in ["https://github.com/", "http://127.0.0.1:5174/"] {
            let url = target.parse().unwrap();
            assert!(website(&url, Some(&dev)), "{target}");
            assert!(!app_url(&url, "tauri", Some(&dev)), "{target}");
        }
        for target in [
            "tauri://localhost.evil.example",
            "tauri://user@localhost",
            "file:///tmp/a.png",
            "data:text/html,hello",
            "javascript:alert(1)",
            "https://user:pass@example.com",
            "http://asset.localhost./tmp/a.png",
        ] {
            let url = target.parse().unwrap();
            assert!(!website(&url, Some(&dev)), "{target}");
            assert!(!app_url(&url, "tauri", Some(&dev)), "{target}");
        }
    }
}
