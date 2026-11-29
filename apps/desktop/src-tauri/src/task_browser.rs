use crate::local_files_store::{Context, LocalFilesState, Store};
use crate::task_browser_platform as platform;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewWindow};
use tokio::sync::oneshot;
use wry::{WebContext, WebView, WebViewBuilder};

#[path = "task_browser_assist.rs"]
pub mod assist;
#[path = "task_browser_session.rs"]
mod session;
pub use session::{
    approve, control, evaluate, history, list, navigate, navigation_result, observation_allowed,
    open_in_browser, present, stop, user_stop,
};

const STATE_EVENT: &str = "desktop:task-browser-state";
const LIMIT: usize = 8;

thread_local! {
    static TABS: RefCell<HashMap<String, Tab>> = RefCell::new(HashMap::new());
    static NEXT_ID: Cell<u64> = const { Cell::new(1) };
}

#[derive(Clone, PartialEq, Eq)]
pub struct Scope {
    pub context: Context,
    pub connection: String,
    pub revision: u64,
    pub conversation: String,
    pub bot: String,
}

impl Scope {
    pub(crate) fn allowed(&self, store: &Store) -> bool {
        store
            .grant_for(&self.context, &self.connection)
            .is_ok_and(|grant| {
                grant.connector_id == "computer-control"
                    && grant.capabilities.browser
                    && grant.revision == self.revision
            })
    }

    pub fn require(&self, app: &AppHandle) -> Result<(), String> {
        let state = app.state::<LocalFilesState>();
        let store = state.lock().map_err(|_| "read_failed")?;
        if self.allowed(&store) {
            Ok(())
        } else {
            Err("permission_denied".into())
        }
    }
}

#[derive(Default)]
pub struct Page {
    pub url: String,
    pub title: String,
    pub status: &'static str,
    pub user: bool,
    pub pending: Option<String>,
    approved: HashSet<String>,
    pub executing: bool,
    presented: bool,
    generation: u64,
    last_action: Option<ActionStatus>,
    takeover: Option<Takeover>,
    assist: Option<assist::Request>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Takeover {
    Pending(Instant),
    Failed,
}

impl Takeover {
    fn status(self) -> &'static str {
        match self {
            Self::Pending(_) => "pending",
            Self::Failed => "failed",
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ActionStatus {
    action: String,
    sequence: u64,
    occurred_at_ms: u64,
}

struct Tab {
    scope: Scope,
    page: Rc<RefCell<Page>>,
    view: WebView,
    #[cfg(windows)]
    _directory: SiteDataDirectory,
}

#[cfg(windows)]
struct SiteDataDirectory(std::path::PathBuf);

#[cfg(windows)]
impl Drop for SiteDataDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "macos")]
impl Drop for Tab {
    fn drop(&mut self) {
        platform::macos::detach(&self.view);
    }
}

fn clean(value: &str, limit: usize) -> String {
    let bytes = value.len().min(limit);
    let end = (0..=bytes)
        .rev()
        .find(|index| value.is_char_boundary(*index))
        .unwrap_or(0);
    value[..end].to_owned()
}

/// App schemes and the app's dev server are never browser targets.
pub(crate) fn web_url(app: &AppHandle, value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    let host = url.host_str()?.trim_end_matches('.');
    let local_app = tauri::is_dev()
        && app
            .config()
            .build
            .dev_url
            .as_ref()
            .is_some_and(|dev| dev.origin() == url.origin());
    (matches!(url.scheme(), "http" | "https")
        && value.len() <= 8192
        && !host.ends_with(".localhost")
        && url.username().is_empty()
        && url.password().is_none()
        && !local_app)
        .then_some(url)
}

pub(crate) fn page_url(value: &str) -> String {
    let Ok(mut url) = Url::parse(value) else {
        return String::new();
    };
    url.set_query(None);
    url.set_fragment(None);
    clean(url.as_str(), 8192)
}

pub fn snapshot(app: &AppHandle) -> Value {
    let state = app.state::<LocalFilesState>();
    let Ok(store) = state.lock() else {
        return json!({"sessions": []});
    };
    let mut rows = TABS.with(|tabs| {
        let Ok(tabs) = tabs.try_borrow() else { return Vec::new() };
        tabs.iter().filter(|(_, tab)| tab.scope.allowed(&store)).map(|(id, tab)| {
            let page = tab.page.borrow();
            let (back, forward) = platform::history(&tab.view, 0);
            json!({"id": id, "conversationId": tab.scope.conversation, "botId": tab.scope.bot,
                "url": page.url, "title": page.title, "userControlled":page.user, "status":page.status,
                "pendingOrigin": page.pending, "canGoBack": back, "canGoForward": forward,
                "takeover": page.takeover.map(Takeover::status), "lastAction": page.last_action,
                "handoff":page.assist.as_ref().map(assist::Request::ui),"engine":"builtin"})
        }).collect::<Vec<_>>()
    });
    rows.extend(crate::browser_skill::snapshot(app, &store));
    rows.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    json!({"sessions": rows})
}

pub(crate) fn notify(app: &AppHandle) {
    let _ = app.emit_to(
        tauri::EventTarget::webview("main"),
        STATE_EVENT,
        snapshot(app),
    );
}

pub fn grants_changed(app: &AppHandle) {
    crate::browser_skill::revoke(app);
    let native = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = native.state::<LocalFilesState>();
        let Ok(store) = state.lock() else {
            return;
        };
        TABS.with(|tabs| tabs.borrow_mut().retain(|_, tab| tab.scope.allowed(&store)));
        drop(store);
        notify(&native);
    });
}

pub fn clear() {
    TABS.with(|tabs| tabs.borrow_mut().clear());
}

pub async fn on_main<T: Send + 'static>(
    window: WebviewWindow,
    run: impl FnOnce(WebviewWindow) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    let native = window.clone();
    let (send, receive) = oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = send.send(run(native));
        })
        .map_err(|_| "operation_failed")?;
    receive.await.map_err(|_| "operation_failed")?
}

fn valid_url(app: &AppHandle, page: &mut Page, value: &str) -> bool {
    if value == "about:blank" {
        return true;
    }
    let Some(url) = web_url(app, value) else {
        return false;
    };
    let origin = url.origin().ascii_serialization();
    if page.user || page.approved.contains(&origin) {
        return true;
    }
    page.pending = Some(origin);
    page.status = "failed";
    false
}

fn page_loading(app: &AppHandle, page: &Rc<RefCell<Page>>, value: String) {
    if let Ok(mut page) = page.try_borrow_mut() {
        if value == "about:blank" && page.status == "ready" {
            return;
        }
        page.url = page_url(&value);
        page.title.clear();
        page.status = "loading";
    }
    notify(app);
}

fn page_finished(app: &AppHandle, page: &Rc<RefCell<Page>>, value: Option<String>, success: bool) {
    if let Ok(mut page) = page.try_borrow_mut() {
        if page.pending.is_none() {
            if let Some(value) = value {
                page.url = page_url(&value);
            }
            page.status = if success { "ready" } else { "failed" };
        }
    }
    notify(app);
}

pub fn start(window: &WebviewWindow, scope: Scope) -> Result<String, String> {
    let app = window.app_handle();
    scope.require(app)?;
    if TABS.with(|tabs| tabs.borrow().len()) >= LIMIT {
        return Err("operation_failed".into());
    }
    let id = NEXT_ID.with(|next| {
        let id = next.get();
        next.set(id + 1);
        format!("task-browser-{id}")
    });
    let page = Rc::new(RefCell::new(Page {
        status: "ready",
        ..Page::default()
    }));
    let check = {
        let app = app.clone();
        let page = page.clone();
        move |value: &str| {
            let Ok(mut state) = page.try_borrow_mut() else {
                return false;
            };
            let allow = valid_url(&app, &mut state, value);
            drop(state);
            if !allow {
                notify(&app);
            }
            allow
        }
    };
    let load_app = app.clone();
    let load_page = page.clone();
    let title_app = app.clone();
    let title_page = page.clone();
    let failure_app = app.clone();
    let failure_page = page.clone();
    #[cfg(windows)]
    let directory = SiteDataDirectory(app.path().temp_dir().map_err(|_| "operation_failed")?.join(
        format!(
            "yonder-{}-{}-{id}",
            std::process::id(),
            crate::local_files_text::now_ms()
        ),
    ));
    #[cfg(windows)]
    let context_path = Some(directory.0.clone());
    #[cfg(target_os = "macos")]
    let context_path = None;
    let mut context = WebContext::new(context_path);
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_visible(false)
        .with_focused(false)
        .with_incognito(true)
        .with_devtools(false)
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_drag_drop_handler(|_| true)
        .with_download_started_handler(|_, _| false)
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_document_title_changed_handler(move |title| {
            if let Ok(mut page) = title_page.try_borrow_mut() {
                page.title = clean(&title, 500);
            }
            notify(&title_app);
        })
        .with_on_page_load_handler(move |event, value| match event {
            wry::PageLoadEvent::Started => page_loading(&load_app, &load_page, value),
            #[cfg(target_os = "macos")]
            wry::PageLoadEvent::Finished => page_finished(&load_app, &load_page, Some(value), true),
            #[cfg(windows)]
            wry::PageLoadEvent::Finished => (),
        });
    #[cfg(windows)]
    let builder = builder.with_navigation_handler(move |url| check(&url));
    let view = builder
        .build_as_child(window)
        .map_err(|_| "operation_failed")?;
    #[cfg(target_os = "macos")]
    platform::macos::observe(&view, check, move || {
        page_finished(&failure_app, &failure_page, None, false)
    });
    #[cfg(windows)]
    platform::windows::observe(&view, move |url, ok| {
        page_finished(&failure_app, &failure_page, Some(url), ok)
    })?;
    platform::interactive(&view, false);
    TABS.with(|tabs| {
        tabs.borrow_mut().insert(
            id.clone(),
            Tab {
                scope,
                page,
                view,
                #[cfg(windows)]
                _directory: directory,
            },
        )
    });
    notify(app);
    Ok(id)
}
