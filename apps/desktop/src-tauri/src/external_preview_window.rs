use std::cell::RefCell;

use tauri::{Manager, WebviewWindow, WindowBuilder, WindowEvent};
use wry::{WebView, WebViewBuilder};

use super::{app_dev_url, on_main_thread, parse_website, website};

const LABEL: &str = "external-preview-window";

thread_local! {
    static VIEW: RefCell<Option<WebView>> = const { RefCell::new(None) };
}

#[tauri::command]
pub async fn open_external_preview_window(
    window: WebviewWindow,
    url: String,
) -> Result<(), String> {
    let url = parse_website(window.app_handle(), &url)?;
    on_main_thread(window, move |window| {
        let app = window.app_handle();
        if let Some(existing) = app.get_window(LABEL) {
            VIEW.with_borrow(|view| {
                view.as_ref()
                    .ok_or_else(|| "Web preview window is closing".to_string())?
                    .load_url(url.as_str())
                    .map_err(|error| error.to_string())
            })?;
            return existing.set_focus().map_err(|error| error.to_string());
        }

        let preview = WindowBuilder::new(app, LABEL)
            .title("Yonder")
            .inner_size(1080.0, 760.0)
            .center()
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?;
        preview.on_window_event(|event| {
            if matches!(event, WindowEvent::Destroyed) {
                VIEW.with(|view| view.take());
            }
        });

        // Remote pages run in Wry without the app's Tauri IPC bridge.
        let dev_url = app_dev_url(app);
        let result = WebViewBuilder::new()
            .with_url(url.as_str())
            .with_incognito(true)
            .with_devtools(false)
            .with_permission_handler(|_| wry::PermissionResponse::Deny)
            .with_drag_drop_handler(|_| true)
            .with_navigation_handler(move |candidate| {
                tauri::Url::parse(&candidate).is_ok_and(|url| website(&url, dev_url.as_ref()))
            })
            .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
            .with_download_started_handler(|_, _| false)
            .build(&preview)
            .map_err(|error| error.to_string())
            .and_then(|view| {
                VIEW.with(|current| current.replace(Some(view)));
                preview.show().map_err(|error| error.to_string())?;
                preview.set_focus().map_err(|error| error.to_string())
            });
        if result.is_err() {
            let _ = preview.destroy();
        }
        result
    })
    .await
}
