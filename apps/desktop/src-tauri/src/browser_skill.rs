use crate::task_browser_bsk::{Bsk, Daemon};
use crate::local_files_store::{Context, LocalFilesState, Store};
use crate::task_browser::{self, Scope};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow};

#[path = "browser_skill_setup.rs"]
pub(crate) mod setup;

#[path = "browser_skill_ops.rs"]
mod ops;
#[path = "browser_skill_start.rs"]
mod start;
use start::start;

const QUICK: Duration = Duration::from_secs(5);
const LIMIT: usize = 8;
static NEXT: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Engine {
    Chrome,
    Edge,
}

impl Engine {
    fn parse(value: &str) -> Option<Self> {
        match value.to_ascii_lowercase().as_str() {
            "chrome" | "google chrome" | "chromium" => Some(Self::Chrome),
            "edge" | "microsoft edge" => Some(Self::Edge),
            _ => None,
        }
    }

    fn store(self) -> &'static str {
        match self {
            Self::Chrome => "https://chromewebstore.google.com/detail/hhcmgoofomhgciiibhipgmgkgnoenaoi",
            Self::Edge => "https://microsoftedge.microsoft.com/addons/detail/browserskill/emacgiaaaiojkkpkddmmdfhmokgmnikg",
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    engine: Engine,
    id: String,
    label: String,
    version: String,
    extension_version: String,
}

#[derive(Clone)]
struct Selection {
    context: Context,
    profile: Profile,
    private: bool,
}

#[derive(Clone)]
struct Session {
    scope: Scope,
    engine: Engine,
    upstream: String,
    daemon: Daemon,
    owned_tabs: HashSet<i64>,
    approved: HashSet<String>,
    refs: HashMap<String, String>,
    observation: Option<Observation>,
    pending_origin: Option<String>,
    url: String,
    title: String,
    busy: bool,
    assist: Option<Value>,
}

#[derive(Clone)]
struct Observation {
    tab: i64,
    url: String,
    context: String,
    id: Option<String>,
}

impl Session {
    fn forget_observation(&mut self) {
        self.observation = None;
        self.refs.clear();
    }
    fn known(&self, scope: &Scope, id: &str) -> Value {
        if &self.scope != scope || self.assist.is_some() {
            return json!({"id":id,"url":"","title":""});
        }
        json!({"id":id,"url":self.url,"title":self.title})
    }

    fn ui(&self, id: &str) -> Value {
        json!({"id":id,"engine":self.engine,"conversationId": self.scope.conversation,"botId":self.scope.bot,
            "url":self.url,"title":self.title,"userControlled":false,"status":"ready","canGoBack":false,"canGoForward":false,
            "pendingOrigin":self.pending_origin,"handoff":self.assist})
    }
}

#[derive(Default)]
pub struct State {
    selected: Option<Selection>,
    sessions: HashMap<String, Session>,
    starting: usize,
}
pub type BrowserSkillState = Mutex<State>;

fn main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("permission_denied".into())
    }
}

fn context(app: &AppHandle) -> Result<Context, String> {
    app.state::<LocalFilesState>()
        .lock()
        .map_err(|_| "read_failed")?
        .context
        .clone()
        .ok_or_else(|| "permission_denied".into())
}

fn profiles(cli: &Bsk) -> Result<Vec<Profile>, &'static str> {
    let rows = cli.json(&["browsers"], QUICK, None)?;
    let rows = rows.as_array().ok_or("operation_failed")?;
    Ok(rows
        .iter()
        .take(30)
        .filter_map(|row| {
            let extension = row["extension_version"].as_str()?;
            // The current shared-control and sensitive-data protections first ship in this pair.
            let mut version = extension.split('.').map(str::parse::<u32>);
            if !matches!(
                (
                    version.next(),
                    version.next(),
                    version.next(),
                    version.next()
                ),
                (Some(Ok(0)), Some(Ok(5)), Some(Ok(_)), None)
            ) || row["unresponsive"] == true
            {
                return None;
            }
            Some(Profile {
                engine: Engine::parse(row["browser_name"].as_str()?)?,
                id: identifier(row["instance_id"].as_str()?)?.into(),
                label: clipped(row["label"].as_str().unwrap_or(""), 100),
                version: clipped(row["browser_version"].as_str().unwrap_or(""), 64),
                extension_version: extension.into(),
            })
        })
        .collect())
}

fn chosen(app: &AppHandle, context: &Context) -> Option<Selection> {
    app.try_state::<BrowserSkillState>()?
        .lock()
        .ok()?
        .selected
        .as_ref()
        .filter(|selected| &selected.context == context)
        .cloned()
}

pub fn selected(app: &AppHandle, scope: &Scope) -> bool {
    chosen(app, &scope.context).is_some()
}

fn has_external(app: &AppHandle, context: &Context) -> bool {
    app.try_state::<BrowserSkillState>().is_some_and(|state| {
        state.lock().is_ok_and(|state| {
            state
                .selected
                .as_ref()
                .is_some_and(|choice| &choice.context == context)
                || state
                    .sessions
                    .values()
                    .any(|session| &session.scope.context == context)
        })
    })
}

pub fn operations(app: &AppHandle, context: &Context) -> &'static [&'static str] {
    if has_external(app, context) {
        &["browser_assist", "browser_tabs", "browser_wait"]
    } else {
        &["browser_assist"]
    }
}

pub fn features(app: &AppHandle, context: &Context) -> &'static [&'static str] {
    if has_external(app, context) {
        &["history", "target_actions", "element_read"]
    } else {
        &["target_actions", "element_read"]
    }
}

pub fn list(app: &AppHandle, scope: &Scope) -> Vec<Value> {
    let Some(state) = app.try_state::<BrowserSkillState>() else {
        return Vec::new();
    };
    let Ok(state) = state.lock() else {
        return Vec::new();
    };
    state
        .sessions
        .iter()
        .filter(|(_, session)| &session.scope == scope)
        .map(|(id, item)| item.known(scope, id))
        .collect()
}

pub fn snapshot(app: &AppHandle, store: &Store) -> Vec<Value> {
    let Some(state) = app.try_state::<BrowserSkillState>() else {
        return Vec::new();
    };
    let Ok(state) = state.lock() else {
        return Vec::new();
    };
    state
        .sessions
        .iter()
        .filter(|(_, session)| session.scope.allowed(store))
        .map(|(id, item)| item.ui(id))
        .collect()
}

fn notify(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || task_browser::notify(&handle));
}

pub fn revoke(app: &AppHandle) {
    let Some(state) = app.try_state::<BrowserSkillState>() else {
        return;
    };
    let grants = app.state::<LocalFilesState>();
    let Ok(grants) = grants.lock() else {
        return;
    };
    let Ok(mut state) = state.lock() else {
        return;
    };
    if state
        .selected
        .as_ref()
        .is_some_and(|selected| grants.context.as_ref() != Some(&selected.context))
    {
        state.selected = None;
    }
    let mut removed = Vec::new();
    state.sessions.retain(|_, session| {
        if session.scope.allowed(&grants) {
            true
        } else {
            removed.push((session.daemon.clone(), session.upstream.clone()));
            false
        }
    });
    drop(state);
    drop(grants);
    if !removed.is_empty() {
        let native = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Ok(cli) = Bsk::installed(&native) {
                for (daemon, upstream) in removed {
                    if cli.daemon().as_ref() == Some(&daemon) {
                        let _ = cli.json(&["session", "stop", &upstream], QUICK, None);
                    }
                }
            }
        });
    }
}

pub fn approve(app: &AppHandle, id: &str, origin: &str, approved: bool) -> Result<(), String> {
    let state = app.state::<BrowserSkillState>();
    let scope = state
        .lock()
        .map_err(|_| "read_failed")?
        .sessions
        .get(id)
        .ok_or("browser_session_not_found")?
        .scope
        .clone();
    scope.require(app)?;
    let mut state = state.lock().map_err(|_| "read_failed")?;
    let item = state
        .sessions
        .get_mut(id)
        .filter(|item| item.scope == scope)
        .ok_or("browser_session_not_found")?;
    if item.busy || item.pending_origin.as_deref() != Some(origin) {
        return Err("permission_denied".into());
    }
    if approved {
        item.approved.insert(origin.into());
    }
    item.pending_origin = None;
    drop(state);
    notify(app);
    Ok(())
}

pub fn owns(id: &str) -> bool {
    id.starts_with("bsk-session-")
}

pub fn user_stop(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<BrowserSkillState>();
    let scope = state
        .lock()
        .map_err(|_| "read_failed")?
        .sessions
        .get(id)
        .ok_or("browser_session_not_found")?
        .scope
        .clone();
    execute(
        app,
        &scope,
        "browser_session",
        &json!({"action":"stop","sessionId":id}),
        &AtomicBool::new(false),
        "",
        None,
    )
    .map(|_| ())
}

pub fn open_in_browser(app: &AppHandle, id: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let session = app
        .state::<BrowserSkillState>()
        .lock()
        .map_err(|_| "read_failed")?
        .sessions
        .get(id)
        .cloned()
        .ok_or("browser_session_not_found")?;
    session.scope.require(app)?;
    let cli = Bsk::installed(app)?;
    if cli.ready_daemon()? != session.daemon {
        return Err("browser_session_not_found".into());
    }
    let tab = ops::owned_tab(&cli, &session, &AtomicBool::new(false))?;
    let url = task_browser::web_url(app, &tab.url).ok_or("permission_denied")?;
    if !session
        .approved
        .contains(&url.origin().ascii_serialization())
    {
        return Err("permission_denied".into());
    }
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "operation_failed".into())
}

pub fn execute(
    app: &AppHandle,
    scope: &Scope,
    op: &str,
    args: &Value,
    cancel: &AtomicBool,
    request: &str,
    task: Option<&str>,
) -> Result<Value, String> {
    scope.require(app)?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let cli = Bsk::installed(app)?;
    if op == "browser_status" {
        let choice = chosen(app, &scope.context).ok_or("permission_denied")?;
        let connected = profiles(&cli)?.into_iter().any(|profile| {
            profile.id == choice.profile.id && profile.engine == choice.profile.engine
        });
        return Ok(
            json!({"kind":"browser_status","installed":true,"daemonRunning":true,"connected":connected,
            "browsers":if connected {json!([{"name":choice.profile.engine,"version":choice.profile.version,"extensions":1}])} else { json!([]) },
            "hint":"BrowserSkill Agent Window for the explicitly selected profile"}),
        );
    }
    if op == "browser_session" && args["action"] == "start" {
        return start(app, &cli, scope, cancel);
    }
    let id = args["sessionId"]
        .as_str()
        .filter(|id| owns(id))
        .ok_or("permission_denied")?;
    let state = app.state::<BrowserSkillState>();
    let mut item = {
        let mut state = state.lock().map_err(|_| "read_failed")?;
        let item = state
            .sessions
            .get_mut(id)
            .filter(|item| &item.scope == scope)
            .ok_or("browser_session_not_found")?;
        if item.busy {
            return Err("permission_denied".into());
        }
        item.busy = true;
        item.clone()
    };
    if op == "browser_assist" {
        if let Some(reason) = args["reason"]
            .as_str()
            .filter(|reason| !reason.is_empty() && reason.len() <= 500)
        {
            let mut state = state.lock().map_err(|_| "read_failed")?;
            if let Some(session) = state.sessions.get_mut(id) {
                session.assist = Some(
                    json!({"requestId":request,"reason":reason,"status":"requested","taskId":task}),
                );
            }
            drop(state);
            notify(app);
        }
    }
    let result = if cli.daemon().as_ref() == Some(&item.daemon) {
        ops::run(app, &cli, &mut item, id, op, args, cancel)
    } else {
        Err("browser_session_not_found".into())
    };
    let mut state = state.lock().map_err(|_| "read_failed")?;
    if !state.sessions.contains_key(id) {
        return Err("permission_denied".into());
    }
    if (op == "browser_session" && result.is_ok())
        || result
            .as_ref()
            .err()
            .is_some_and(|error| error == "browser_session_not_found")
    {
        state.sessions.remove(id);
    } else {
        item.busy = false;
        item.assist = None;
        state.sessions.insert(id.into(), item);
    }
    drop(state);
    notify(app);
    result
}

fn identifier(value: &str) -> Option<&str> {
    (value.len() <= 128
        && !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'))
    .then_some(value)
}

fn clipped(text: &str, limit: usize) -> String {
    let end = text.floor_char_boundary(text.len().min(limit));
    text[..end]
        .chars()
        .filter(|character| !character.is_control())
        .collect()
}
