use std::cell::{Cell, RefCell};

use serde::Deserialize;
use tauri::{
    webview::NewWindowResponse, AppHandle, Emitter, Manager, Url, WebviewWindow,
    WebviewWindowBuilder,
};
use crate::web_navigation::{app_dev_url, app_url, parse_website, website};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    Rect, WebContext, WebView, WebViewBuilder,
};

#[path = "external_preview_window.rs"]
pub(crate) mod standalone;

const MAIN: &str = "main";
const OPEN_EVENT: &str = "desktop:external-url";
const STATUS_EVENT: &str = "desktop:external-preview-status";

#[cfg(target_os = "macos")]
#[path = "external_preview_macos.rs"]
mod macos;

thread_local! {
    // Wry owns platform UI objects that must be used and dropped on the event loop.
    static PREVIEW: RefCell<Option<Preview>> = const { RefCell::new(None) };
    static LATEST_REQUEST: Cell<(u64, bool)> = const { Cell::new((0, false)) };
}

struct Preview {
    request_id: u64,
    view: WebView,
}

#[cfg(target_os = "macos")]
impl Drop for Preview {
    fn drop(&mut self) {
        macos::detach_child(&self.view);
    }
}

#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Bounds {
    pub(crate) fn rect(&self) -> Result<Rect, String> {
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
    let popup_app = app.handle().clone();
    let builder = WebviewWindowBuilder::from_config(app, config)?
        .on_page_load(|window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                let _ = window.run_on_main_thread(reset_preview);
            }
        })
        .on_new_window(move |url, _| {
            if website(&url, popup_dev.as_ref()) {
                emit_open(&popup_app, &url);
            }
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let builder = {
        let app = app.handle().clone();
        let scheme = if config.use_https_scheme {
            "https"
        } else {
            "http"
        };
        builder.on_navigation(move |url| main_navigation(&app, url, scheme, dev_url.as_ref()))
    };
    let window = builder.build()?;
    #[cfg(target_os = "macos")]
    macos::attach_primary(&window, dev_url)?;
    Ok(window)
}

fn allow_main_navigation(url: &Url, scheme: &str, dev_url: Option<&Url>) -> bool {
    if app_url(url, scheme, dev_url) {
        return true;
    }
    if url.scheme() == "blob" {
        if let Ok(inner) = Url::parse(url.path()) {
            if app_url(&inner, scheme, dev_url) {
                return true;
            }
        }
    }
    false
}

fn main_navigation(app: &AppHandle, url: &Url, scheme: &str, dev_url: Option<&Url>) -> bool {
    if allow_main_navigation(url, scheme, dev_url) {
        return true;
    }
    if website(url, dev_url) {
        emit_open(app, url);
    }
    false
}

fn reset_preview() {
    PREVIEW.with(|preview| preview.take());
    LATEST_REQUEST.set((0, false));
}

pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() == MAIN && matches!(event, tauri::WindowEvent::Destroyed) {
        reset_preview();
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
        if request_id <= LATEST_REQUEST.get().0 {
            return Ok(());
        }
        LATEST_REQUEST.set((request_id, true));
        PREVIEW.with(|preview| preview.take());
        let preview = Preview {
            request_id,
            view: make_view(&window, request_id, &url, bounds)?,
        };
        if (request_id, true) != LATEST_REQUEST.get() {
            return Ok(());
        }
        emit_status(window.app_handle(), request_id, url.as_str(), "loading");
        preview
            .view
            .load_url(url.as_str())
            .map_err(|error| error.to_string())?;
        if (request_id, true) == LATEST_REQUEST.get() {
            PREVIEW.with(|current| current.replace(Some(preview)));
        }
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
    #[cfg(target_os = "macos")]
    macos::observe_child(&view, app.clone(), request_id, url.to_string());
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
        if request_id >= LATEST_REQUEST.get().0 {
            LATEST_REQUEST.set((request_id, false));
            PREVIEW.with(|preview| preview.take());
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_same_origin_blob_downloads_and_blocks_external_blobs() {
        let own_http = Url::parse("blob:http://tauri.localhost/abc-123").unwrap();
        let own_https = Url::parse("blob:https://tauri.localhost/abc-123").unwrap();
        let evil = Url::parse("blob:https://evil.example/abc-123").unwrap();
        let dev = Url::parse("http://localhost:5173").unwrap();
        let own_dev = Url::parse("blob:http://localhost:5173/abc-123").unwrap();

        assert!(allow_main_navigation(&own_http, "http", None));
        assert!(allow_main_navigation(&own_https, "https", None));
        assert!(!allow_main_navigation(&evil, "https", None));
        assert!(allow_main_navigation(&own_dev, "http", Some(&dev)));
        assert!(!allow_main_navigation(&evil, "http", Some(&dev)));
    }
}
