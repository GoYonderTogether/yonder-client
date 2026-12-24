#![allow(dead_code)]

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
#[path = "browser_providers.rs"]
pub(crate) mod providers;
#[path = "browser_skill_start.rs"]
mod start;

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
    fn provider(self) -> providers::Provider {
        match self {
            Self::Chrome => providers::Provider::Chrome,
            Self::Edge => providers::Provider::Edge,
        }
    }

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

#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    engine: Engine,
    id: String,
    label: String,
    version: String,
    extension_version: String,
}

#[derive(Clone, PartialEq, Eq)]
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
        json!({"id":id,"url":self.url,"title":self.title,"provider":self.engine.provider().id()})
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

fn active_grant(app: &AppHandle) -> Result<(Context, (String, u64)), String> {
    let grants = app.state::<LocalFilesState>();
    let grants = grants.lock().map_err(|_| "read_failed")?;
    let context = grants.context.as_ref().ok_or("permission_denied")?;
    let grant = browser_grant(&grants, context).ok_or("permission_denied")?;
    Ok((context.clone(), grant))
}

// A saved grant alone does not authorize this session. It must still be ready on this device.
fn browser_grant(store: &Store, context: &Context) -> Option<(String, u64)> {
    store.require(context).ok()?;
    store
        .grants
        .iter()
        .find(|grant| {
            grant.matches(context)
                && grant.connector_id == "computer-control"
                && grant.capabilities.browser
                && store.allowed.contains(&grant.connection_id)
        })
        .map(|grant| (grant.connection_id.clone(), grant.revision))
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
        &["history", "target_actions", "element_read", "provider_selection"]
    } else {
        &["target_actions", "element_read", "provider_selection"]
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
    state.clear_revoked_choice(&grants);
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

impl State {
    fn select(
        &mut self,
        grants: &Store,
        expected: (String, u64),
        choice: Selection,
    ) -> Result<(), String> {
        if browser_grant(grants, &choice.context) != Some(expected) {
            return Err("permission_denied".into());
        }
        self.selected = Some(choice);
        Ok(())
    }

    fn clear_revoked_choice(&mut self, grants: &Store) {
        if self
            .selected
            .as_ref()
            .is_some_and(|choice| browser_grant(grants, &choice.context).is_none())
        {
            self.selected = None;
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_files_store::{Capabilities, Grant};

    #[test]
    fn signed_in_choice_cannot_survive_revocation_or_return_from_stale_discovery() {
        let context = Context {
            owner_id: "owner".into(),
            device_id: "device".into(),
            session_id: "session".into(),
        };
        let grant = Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: "a".into(),
            root: Default::default(),
            scope: "device".into(),
            connector_id: "computer-control".into(),
            capabilities: Capabilities {
                browser: true,
                terminal: true,
                ..Default::default()
            },
            revision: 1,
        };
        let mut store = Store {
            context: Some(context.clone()),
            grants: vec![grant.clone()],
            ..Store::default()
        };
        let choice = Selection {
            context: context.clone(),
            profile: Profile {
                engine: Engine::Chrome,
                id: "profile".into(),
                label: String::new(),
                version: String::new(),
                extension_version: String::new(),
            },
            private: false,
        };
        let mut state = State::default();
        assert!(browser_grant(&store, &context).is_none());
        store.allowed.insert("a".into());
        let first = browser_grant(&store, &context).unwrap();
        state.select(&store, first.clone(), choice.clone()).unwrap();
        state.clear_revoked_choice(&store);
        assert!(state.selected.is_some());
        store.grants[0].capabilities.browser = false;
        state.clear_revoked_choice(&store);
        assert!(state.selected.is_none());
        assert!(state.select(&store, first.clone(), choice.clone()).is_err());
        store.grants[0].capabilities.browser = true;
        store.grants[0].revision += 1;
        assert!(state.select(&store, first, choice.clone()).is_err());
        let current = browser_grant(&store, &context).unwrap();
        state.select(&store, current, choice).unwrap();
        store.grants.push(Grant {
            connection_id: "b".into(),
            ..grant
        });
        store.allowed.insert("b".into());
        store.allowed.remove("a");
        state.clear_revoked_choice(&store);
        assert!(state.selected.is_some());
        store.allowed.clear();
        state.clear_revoked_choice(&store);
        assert!(state.selected.is_none());
    }
}
