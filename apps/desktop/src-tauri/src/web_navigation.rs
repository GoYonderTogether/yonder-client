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

// A user-clicked Codex thread can go to the OS opener. It must never be a webview destination.
// Match the original bytes, since URL parsers may silently normalize an unrelated path.
fn codex_thread(url: &str) -> bool {
    url.strip_prefix("codex://threads/").is_some_and(|id| {
        id.len() == 36
            && id.bytes().enumerate().all(|(index, byte)| match index {
                8 | 13 | 18 | 23 => byte == b'-',
                _ => byte.is_ascii_hexdigit(),
            })
    })
}

pub fn guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("yonder-navigation")
        .on_navigation(|view: &tauri::Webview, url| {
            if view.label() != MAIN {
                return true;
            }
            let app = view.app_handle();
            let scheme = if cfg!(any(target_os = "android", windows)) {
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
pub async fn open_external_link(
    window: WebviewWindow,
    url: String,
) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Links can only be opened from the main window".into());
    }
    let app = window.app_handle();
    let url = if codex_thread(&url) {
        url
    } else {
        parse_website(app, &url)?.to_string()
    };
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_literal_codex_thread_uris_reach_the_opener() {
        let id = "12345678-1234-1234-1234-123456789abc";
        let thread = format!("codex://threads/{id}");
        assert!(codex_thread(&thread));
        assert!(!website(&thread.parse().unwrap(), None));
        for invalid in [
            format!("codex://other/{id}"),
            format!("codex://name@threads/{id}"),
            format!("codex://threads/other/../{id}"),
            format!("codex://threads/{}", id.replace('-', "a")),
            format!("{thread}?next=secret"),
            format!("{thread}#fragment"),
            format!("{thread}/"),
            format!("{thread}\n"),
            "codex://threads/xyz".to_string(),
        ] {
            assert!(!codex_thread(&invalid), "{invalid}");
        }
    }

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
