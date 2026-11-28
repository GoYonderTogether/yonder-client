use std::cell::RefCell;

use serde::Deserialize;
use tauri::{
    webview::NewWindowResponse, AppHandle, Emitter, Manager, Url, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    Rect, WebContext, WebView, WebViewBuilder,
};

const MAIN: &str = "main";
const OPEN_EVENT: &str = "desktop:external-url";
const STATUS_EVENT: &str = "desktop:external-preview-status";

thread_local! {
    // Wry owns platform UI objects that must be used and dropped on the event loop.
    static PREVIEW: RefCell<Option<Preview>> = const { RefCell::new(None) };
}

struct Preview {
    request_id: u64,
    view: WebView,
}

#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Bounds {
    fn rect(&self) -> Result<Rect, String> {
        if ![self.x, self.y, self.width, self.height]
            .into_iter()
            .all(|value| value.is_finite() && (0.0..=i32::MAX as f64).contains(&value))
            || self.width < 1.0
            || self.height < 1.0
        {
            return Err("Invalid web preview bounds".into());
        }
        Ok(Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width, self.height).into(),
        })
    }
}

fn app_url(url: &Url, dev_url: Option<&Url>) -> bool {
    if url.username() != "" || url.password().is_some() {
        return false;
    }
    let bundled = matches!(
        (url.scheme(), url.host_str(), url.port()),
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
    );
    bundled || dev_url.is_some_and(|dev| url.origin() == dev.origin())
}

fn website(url: &Url, dev_url: Option<&Url>) -> bool {
    matches!(url.scheme(), "https" | "http")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            let host = host.trim_end_matches('.');
            !host.ends_with(".localhost")
        })
        && !app_url(url, dev_url)
}

fn app_dev_url(app: &AppHandle) -> Option<Url> {
    if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    }
}

fn emit_open(app: &AppHandle, url: &Url) {
    let _ = app.emit_to(tauri::EventTarget::webview(MAIN), OPEN_EVENT, url.as_str());
}

fn emit_status(app: &AppHandle, request_id: u64, url: &str, status: &str) {
    let _ = app.emit_to(
        tauri::EventTarget::webview(MAIN),
        STATUS_EVENT,
        serde_json::json!({"requestId": request_id, "url": url, "status": status}),
    );
}

pub fn defer_main_window(context: &mut tauri::Context<tauri::Wry>) {
    if let Some(main) = context
        .config_mut()
        .app
        .windows
        .iter_mut()
        .find(|config| config.label == MAIN)
    {
        main.create = false;
    }
}

pub fn build_main(app: &tauri::App) -> tauri::Result<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == MAIN)
        .ok_or_else(|| tauri::Error::WebviewNotFound)?;
    let dev_url = app_dev_url(app.handle());
    let popup_dev = dev_url.clone();
    let navigation_app = app.handle().clone();
    let popup_app = app.handle().clone();
    WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(move |url| {
            if app_url(url, dev_url.as_ref()) || trusted_auth_frame(url) {
                return true;
            }
            if website(url, dev_url.as_ref()) {
                emit_open(&navigation_app, url);
            }
            false
        })
        .on_new_window(move |url, _| {
            if website(&url, popup_dev.as_ref()) {
                emit_open(&popup_app, &url);
            }
            NewWindowResponse::Deny
        })
        .build()
}

fn trusted_auth_frame(url: &Url) -> bool {
    // WKWebView runs the navigation callback for subframes as well as the main page.
    #[cfg(target_os = "macos")]
    if url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
    {
        return matches!(
            (url.host_str(), url.path()),
            (Some("open.weixin.qq.com"), "/connect/qrconnect")
                | (
                    Some("yonderbot.net" | "yonder.zethai.cn"),
                    "/v1/auth/wechat/web/callback"
                )
        );
    }
    let _ = url;
    false
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() == MAIN && matches!(event, tauri::WindowEvent::Destroyed) {
        PREVIEW.with(|preview| preview.take());
    }
}

async fn on_main_thread(
    window: WebviewWindow,
    run: impl FnOnce(WebviewWindow) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Web preview is available in the main window".into());
    }
    let native = window.clone();
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = send.send(run(native));
        })
        .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

fn parse_website(app: &AppHandle, url: &str) -> Result<Url, String> {
    Url::parse(url)
        .ok()
        .filter(|url| website(url, app_dev_url(app).as_ref()))
        .ok_or_else(|| "Only external HTTP and HTTPS links can be opened".into())
}

#[tauri::command]
pub async fn open_external_preview(
    window: WebviewWindow,
    url: String,
    bounds: Bounds,
    request_id: u64,
) -> Result<(), String> {
    let url = parse_website(window.app_handle(), &url)?;
    let bounds = bounds.rect()?;
    on_main_thread(window, move |window| {
        PREVIEW.with(|preview| preview.take());
        let view = make_view(&window, request_id, &url, bounds)?;
        emit_status(window.app_handle(), request_id, url.as_str(), "loading");
        view.load_url(url.as_str())
            .map_err(|error| error.to_string())?;
        PREVIEW.with(|preview| preview.replace(Some(Preview { request_id, view })));
        Ok(())
    })
    .await
}

fn make_view(
    window: &WebviewWindow,
    request_id: u64,
    url: &Url,
    bounds: Rect,
) -> Result<WebView, String> {
    let app = window.app_handle();
    let dev_url = app_dev_url(app);
    let popup_app = app.clone();
    let popup_dev = dev_url.clone();
    let download_app = app.clone();
    let download_dev = dev_url.clone();
    let original_url = url.to_string();
    #[cfg(windows)]
    let directory = Some(
        app.path()
            .app_local_data_dir()
            .map_err(|error| error.to_string())?
            .join("ExternalPreview"),
    );
    #[cfg(target_os = "macos")]
    let directory = None;
    let mut context = WebContext::new(directory);
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_bounds(bounds)
        .with_visible(false)
        .with_focused(false)
        .with_devtools(false)
        .with_incognito(true)
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_drag_drop_handler(|_| true)
        .with_initialization_script("for (const type of ['dragover', 'drop']) addEventListener(type, event => event.preventDefault(), true)")
        .with_navigation_handler(move |candidate| {
            matches!(candidate.as_str(), "about:blank" | "about:srcdoc")
                || Url::parse(&candidate).is_ok_and(|url| website(&url, dev_url.as_ref()))
        })
        .with_new_window_req_handler(move |candidate, _| {
            if let Ok(url) = Url::parse(&candidate) {
                if website(&url, popup_dev.as_ref()) {
                    emit_open(&popup_app, &url);
                }
            }
            wry::NewWindowResponse::Deny
        })
        .with_download_started_handler(move |candidate, _| {
            let candidate = Url::parse(&candidate).ok().filter(|url| website(url, download_dev.as_ref()));
            emit_status(&download_app, request_id, candidate.as_ref().map_or(&original_url, Url::as_str), "failed");
            false
        });
    #[cfg(target_os = "macos")]
    let builder = {
        use wry::WebViewBuilderExtDarwin;
        let load_app = app.clone();
        let app = app.clone();
        let url = url.to_string();
        builder
            .with_on_page_load_handler(move |event, candidate| {
                if matches!(event, wry::PageLoadEvent::Finished) {
                    if let Ok(url) = parse_website(&load_app, &candidate) {
                        emit_status(&load_app, request_id, url.as_str(), "ready");
                    }
                }
            })
            .with_on_web_content_process_terminate_handler(move || {
                emit_status(&app, request_id, &url, "failed");
            })
    };
    let view = builder
        .build_as_child(window)
        .map_err(|error| error.to_string())?;
    #[cfg(windows)]
    attach_windows_load_handler(&view, app.clone(), request_id, url.to_string())?;
    Ok(view)
}

#[cfg(windows)]
fn attach_windows_load_handler(
    view: &WebView,
    app: AppHandle,
    request_id: u64,
    original: String,
) -> Result<(), String> {
    use webview2_com::{take_pwstr, NavigationCompletedEventHandler};
    use wry::WebViewExtWindows;

    let handler = NavigationCompletedEventHandler::create(Box::new(move |webview, args| {
        let (Some(webview), Some(args)) = (webview, args) else {
            return Ok(());
        };
        let mut source = Default::default();
        let mut success = Default::default();
        unsafe {
            args.IsSuccess(&mut success)?;
            webview.Source(&mut source)?;
        }
        let source = take_pwstr(source);
        if let Ok(url) = parse_website(&app, &source) {
            let status = if success.as_bool() { "ready" } else { "failed" };
            emit_status(&app, request_id, url.as_str(), status);
        } else if !success.as_bool() {
            emit_status(&app, request_id, &original, "failed");
        }
        Ok(())
    }));
    unsafe { view.webview().add_NavigationCompleted(&handler, &mut 0) }
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn set_external_preview_bounds(
    window: WebviewWindow,
    bounds: Option<Bounds>,
    request_id: u64,
) -> Result<(), String> {
    let bounds = bounds.map(|bounds| bounds.rect()).transpose()?;
    on_main_thread(window, move |_| {
        PREVIEW.with(|preview| {
            let preview = preview.borrow();
            let Some(preview) = preview
                .as_ref()
                .filter(|preview| preview.request_id == request_id)
            else {
                return Ok(());
            };
            if let Some(bounds) = bounds {
                preview
                    .view
                    .set_bounds(bounds)
                    .map_err(|error| error.to_string())?;
            }
            preview
                .view
                .set_visible(bounds.is_some())
                .map_err(|error| error.to_string())
        })
    })
    .await
}

#[tauri::command]
pub async fn close_external_preview(window: WebviewWindow, request_id: u64) -> Result<(), String> {
    on_main_thread(window, move |_| {
        PREVIEW.with(|preview| {
            if preview
                .borrow()
                .as_ref()
                .is_some_and(|preview| preview.request_id == request_id)
            {
                preview.take();
            }
        });
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn open_external_preview_in_browser(window: WebviewWindow, url: String) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("Web preview is available in the main window".into());
    }
    let app = window.app_handle();
    let url = parse_website(app, &url)?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_webviews_and_the_app_have_disjoint_navigation() {
        let dev: Url = "http://127.0.0.1:5173/".parse().unwrap();
        for target in [
            "tauri://localhost/messages/main",
            "http://tauri.localhost/",
            "http://127.0.0.1:5173/messages/main",
        ] {
            let url = target.parse().unwrap();
            assert!(app_url(&url, Some(&dev)), "{target}");
            assert!(!website(&url, Some(&dev)), "{target}");
        }
        for target in ["https://github.com/", "http://127.0.0.1:5174/"] {
            let url = target.parse().unwrap();
            assert!(website(&url, Some(&dev)), "{target}");
            assert!(!app_url(&url, Some(&dev)), "{target}");
        }
        for target in [
            "file:///tmp/a.png",
            "data:text/html,hello",
            "javascript:alert(1)",
            "https://user:pass@example.com",
            "http://asset.localhost./tmp/a.png",
        ] {
            assert!(!website(&target.parse().unwrap(), Some(&dev)), "{target}");
        }
    }
}
