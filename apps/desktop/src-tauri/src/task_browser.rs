//! Only explicitly selected external browser profiles, scoped to the issuing task.
use crate::browser_skill::{self, providers};
use crate::local_files_store::{Context, LocalFilesState, Store};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewWindow};

#[path = "task_browser_command_auth.rs"]
mod auth;
use auth::{authorize, handle, Command, Ticket};
const STATE_EVENT: &str = "desktop:task-browser-state";

#[derive(Clone, PartialEq, Eq)]
pub struct Scope {
    pub context: Context,
    pub connection: String,
    pub revision: u64,
    pub conversation: String,
    pub bot: String,
    pub task: Option<String>,
}

impl Scope {
    pub(crate) fn allowed(&self, store: &Store) -> bool {
        store
            .grant_for(&self.context, &self.connection)
            .is_ok_and(|grant| {
                grant.connector_id == "computer-control"
                    && grant.scope == "device"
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
    url.as_str().chars().take(8192).collect()
}

fn snapshot(app: &AppHandle) -> Value {
    let state = app.state::<LocalFilesState>();
    let Ok(store) = state.lock() else {
        return json!({"sessions":[]});
    };
    json!({"sessions":browser_skill::snapshot(app,&store)})
}

pub(crate) fn notify(app: &AppHandle) {
    let _ = app.emit_to(
        tauri::EventTarget::webview("main"),
        STATE_EVENT,
        snapshot(app),
    );
}

pub fn grants_changed(app: &AppHandle) {
    browser_skill::revoke(app);
    notify(app);
}

fn execute(ticket: Arc<Ticket>, command: Command) -> Result<Value, String> {
    ticket.active()?;
    let app = &ticket.app;
    let scope = &ticket.scope;
    let op = command.operation.as_str();
    let args = &command.args;
    let provider = providers::requested(op, args)?;
    if op == "browser_status" {
        return Ok(providers::status(app, scope));
    }
    scope
        .task
        .as_deref()
        .filter(|id| id.starts_with("run_") && handle(id, 128))
        .ok_or("permission_denied")?;
    match (op, args["action"].as_str()) {
        ("browser_session", Some("start")) => providers::start_external(
            app,
            scope,
            provider.ok_or("permission_denied")?,
            &ticket.cancelled,
        ),
        ("browser_session", Some("list")) => {
            Ok(json!({"kind":"browser_session","sessions":browser_skill::list(app,scope)}))
        }
        ("browser_session", Some("stop")) | ("browser_navigate" | "browser_observe", None) => {
            browser_skill::execute(app, scope, op, args, &ticket.cancelled)
        }
        _ => Err("permission_denied".into()),
    }
}

#[tauri::command]
pub async fn task_browser_execute(
    window: WebviewWindow,
    context: Context,
    command: Value,
) -> Value {
    let outcome = async {
        let command: Command = serde_json::from_value(command).map_err(|_| "permission_denied")?;
        let ticket = authorize(&window, context, &command)?;
        let active = ticket.clone();
        let result = tauri::async_runtime::spawn_blocking(move || execute(active, command))
            .await
            .map_err(|_| "operation_failed")??;
        ticket.active()?;
        Ok::<Value, String>(result)
    }
    .await;
    match outcome {
        Ok(result) => json!({"ok":true,"result":result}),
        Err(error) if error == "invalid_request" => json!({"ok":false,"error":"operation_failed"}),
        Err(error) => json!({"ok":false,"error":error}),
    }
}

#[tauri::command]
pub fn task_browser_cancel(window: WebviewWindow, command_id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    if let Some((_, flag)) = window
        .app_handle()
        .state::<LocalFilesState>()
        .lock()
        .map_err(|_| "read_failed")?
        .running
        .get(&command_id)
    {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub fn task_browser_state(window: WebviewWindow) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    Ok(snapshot(window.app_handle()))
}

#[tauri::command]
pub fn task_browser_approve_origin(
    window: WebviewWindow,
    session_id: String,
    origin: String,
    approved: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    browser_skill::approve(window.app_handle(), &session_id, &origin, approved)
}

#[tauri::command]
pub async fn task_browser_stop(window: WebviewWindow, session_id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || browser_skill::user_stop(&app, &session_id))
        .await
        .map_err(|_| "operation_failed")?
}
