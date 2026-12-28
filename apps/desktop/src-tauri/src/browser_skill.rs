use crate::local_files_store::{Context, LocalFilesState, Store};
use crate::task_browser::{self, Scope};
use crate::task_browser_bsk::{Bsk, Daemon};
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
    grant: (String, u64),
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
        if &self.scope != scope {
            return json!({"id":id,"url":"","title":""});
        }
        json!({"id":id,"url":self.url,"title":self.title,"provider":self.engine.provider().id()})
    }

    fn ui(&self, id: &str) -> Value {
        json!({"id":id,"engine":self.engine,"conversationId": self.scope.conversation,"botId":self.scope.bot,
            "url":self.url,"title":self.title,"userControlled":false,"status":"ready","canGoBack":false,"canGoForward":false,
            "pendingOrigin":self.pending_origin})
    }
}

#[derive(Default)]
pub struct State {
    selected: Vec<Selection>,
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

pub(crate) fn active_grant(app: &AppHandle) -> Result<(Context, (String, u64)), String> {
    let grants = app.state::<LocalFilesState>();
    let grants = grants.lock().map_err(|_| "read_failed")?;
    let context = grants.context.as_ref().ok_or("permission_denied")?;
    let grant = browser_grant(&grants, context).ok_or("permission_denied")?;
    Ok((context.clone(), grant))
}

// A saved grant alone does not authorize this session. It must still be ready on this device.
fn browser_grant(store: &Store, context: &Context) -> Option<(String, u64)> {
    store.require(context).ok()?;
    let mut matches = store.grants.iter().filter(|grant| {
        grant.matches(context)
            && grant.scope == "device"
            && grant.connector_id == "computer-control"
            && grant.capabilities.browser
            && store.allowed.contains(&grant.connection_id)
    });
    let grant = matches.next()?;
    matches
        .next()
        .is_none()
        .then(|| (grant.connection_id.clone(), grant.revision))
}

#[derive(Default)]
struct ProfileScan {
    profiles: Vec<Profile>,
    incompatible: Vec<Engine>,
    unavailable: Vec<Engine>,
}

fn profiles(cli: &Bsk) -> Result<Vec<Profile>, &'static str> {
    Ok(scan_profiles(cli)?.profiles)
}

fn scan_profiles(cli: &Bsk) -> Result<ProfileScan, &'static str> {
    let response = cli.json(&["browsers"], QUICK, None)?;
    Ok(parse_profiles(
        response.as_array().ok_or("operation_failed")?,
    ))
}

fn parse_profiles(rows: &[Value]) -> ProfileScan {
    // The CLI targets an extension by ID alone. Never pick a duplicate, even
    // across engines or if one duplicate was filtered out as unresponsive.
    let mut ids = HashSet::new();
    let duplicates: HashSet<_> = rows
        .iter()
        .filter_map(|row| row["instance_id"].as_str())
        .filter(|id| !ids.insert(*id))
        .collect();
    let mut scan = ProfileScan::default();
    for (index, row) in rows.iter().enumerate() {
        let Some(engine) = row["browser_name"].as_str().and_then(Engine::parse) else {
            continue;
        };
        let id = row["instance_id"].as_str().unwrap_or_default();
        let extension = row["extension_version"].as_str().unwrap_or_default();
        // The current shared-control and sensitive-data protections first ship in this pair.
        let mut version = extension.split('.').map(str::parse::<u32>);
        let rejected = if index >= 30
            || row["unresponsive"] == true
            || identifier(id).is_none()
            || duplicates.contains(id)
            || extension.is_empty()
        {
            &mut scan.unavailable
        } else if !matches!(
            (
                version.next(),
                version.next(),
                version.next(),
                version.next()
            ),
            (Some(Ok(0)), Some(Ok(5..=7)), Some(Ok(_)), None)
        ) {
            &mut scan.incompatible
        } else {
            scan.profiles.push(Profile {
                engine,
                id: id.into(),
                label: clipped(row["label"].as_str().unwrap_or(""), 100),
                version: clipped(row["browser_version"].as_str().unwrap_or(""), 64),
                extension_version: extension.into(),
            });
            continue;
        };
        // Only report the engine for an unusable identity. Another valid profile
        // on the same engine remains available for an explicit choice.
        if !rejected.contains(&engine) {
            rejected.push(engine);
        }
    }
    scan
}

#[test]
fn profile_scan_keeps_rejected_identities_out_of_executable_profiles() {
    let scan = parse_profiles(&[
        json!({"browser_name":"Chrome","instance_id":"old","extension_version":"0.4.9"}),
        json!({"browser_name":"Chrome","instance_id":"future","extension_version":"0.8.0"}),
        json!({"browser_name":"Chrome","instance_id":"usable","extension_version":"0.7.1"}),
        json!({"browser_name":"Edge","instance_id":"hung","unresponsive":true,"extension_version":"0.5.0"}),
        json!({"browser_name":"Edge","instance_id":"shared","extension_version":"0.5.0"}),
        json!({"browser_name":"Chrome","instance_id":"shared","extension_version":"0.4.9"}),
        json!({"browser_name":"Edge","instance_id":"ok","extension_version":"0.5.0"}),
    ]);
    assert_eq!(json!(scan.incompatible), json!(["chrome"]));
    assert_eq!(json!(scan.unavailable), json!(["edge", "chrome"]));
    assert_eq!(
        scan.profiles
            .iter()
            .map(|p| p.id.as_str())
            .collect::<Vec<_>>(),
        ["usable", "ok"]
    );
}

// Each browser keeps its own authorized profile until disabled or revoked.
fn choices(app: &AppHandle, context: &Context, connected: &[Profile]) -> Vec<Selection> {
    let grants = app.state::<LocalFilesState>();
    let Ok(grants) = grants.lock() else {
        return Vec::new();
    };
    let state = app.state::<BrowserSkillState>();
    let Ok(mut state) = state.lock() else {
        return Vec::new();
    };
    state.clear_revoked_choice(&grants);
    state.restore(&grants, context, connected);
    state
        .selected
        .iter()
        .filter(|item| &item.context == context)
        .cloned()
        .collect()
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
    let State {
        selected, sessions, ..
    } = &mut *state;
    let mut removed = Vec::new();
    sessions.retain(|_, session| {
        if session.scope.allowed(&grants)
            && selected
                .iter()
                .any(|s| s.profile.engine == session.engine && s.context == session.scope.context)
        {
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
    // The official extension stores an opaque 8-hex instance ID per profile.
    // Never use labels, browser order, a private choice, or a previous session.
    fn restore(&mut self, grants: &Store, context: &Context, connected: &[Profile]) {
        let Some(grant) = browser_grant(grants, context) else {
            return;
        };
        let Some(saved) = grants.browser_profiles.get(&grant) else {
            return;
        };
        for engine in [Engine::Chrome, Engine::Edge] {
            if self.selected.iter().any(|s| s.profile.engine == engine) {
                continue;
            }
            let Some(id) = saved.get(engine.provider().id()) else {
                continue;
            };
            let mut matches = connected.iter().filter(|p| p.id == *id);
            let Some(profile) = matches.next() else {
                continue;
            };
            if profile.engine != engine || matches.next().is_some() || !persistent_id(id) {
                continue;
            }
            self.selected.insert(
                0,
                Selection {
                    context: context.clone(),
                    grant: grant.clone(),
                    profile: profile.clone(),
                    private: false,
                },
            );
        }
    }

    fn update(
        &mut self,
        grants: &mut Store,
        file: &std::path::Path,
        context: Context,
        grant: (String, u64),
        engine: Engine,
        choice: Option<(Profile, bool)>,
    ) -> Result<(), String> {
        if browser_grant(grants, &context).as_ref() != Some(&grant) {
            return Err("permission_denied".into());
        }
        let previous = grants
            .browser_profiles
            .get(&grant)
            .cloned()
            .unwrap_or_default();
        let saved = grants.browser_profiles.entry(grant.clone()).or_default();
        let key = engine.provider().id();
        saved.remove(key);
        if let Some((profile, false)) = &choice {
            if persistent_id(&profile.id) {
                saved.insert(key.into(), profile.id.clone());
            }
        }
        if *saved != previous {
            if let Err(error) = grants.persist(file) {
                grants.browser_profiles.insert(grant, previous);
                return Err(error);
            }
        }
        self.selected.retain(|old| old.profile.engine != engine);
        if let Some((profile, private)) = choice {
            self.selected.push(Selection {
                context,
                grant,
                profile,
                private,
            });
        }
        Ok(())
    }

    fn clear_revoked_choice(&mut self, grants: &Store) {
        self.selected.retain(|choice| {
            browser_grant(grants, &choice.context).as_ref() == Some(&choice.grant)
        });
    }
}

fn persistent_id(id: &str) -> bool {
    id.len() == 8
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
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
    if item.pending_origin.as_deref() != Some(origin) {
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
    )
    .map(|_| ())
}

// This runs on the command's blocking worker. Keep the navigation pending while
// the existing origin prompt is visible, leaving time for navigation within 60s.
fn wait_for_origin(
    app: &AppHandle,
    item: &mut Session,
    id: &str,
    url: &str,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let origin = task_browser::web_url(app, url)
        .ok_or("permission_denied")?
        .origin()
        .ascii_serialization();
    if item.approved.contains(&origin) {
        return Ok(());
    }
    let state = app.state::<BrowserSkillState>();
    item.pending_origin = None;
    state
        .lock()
        .map_err(|_| "read_failed")?
        .sessions
        .get_mut(id)
        .ok_or("browser_session_not_found")?
        .pending_origin = Some(origin.clone());
    notify(app);
    let until = std::time::Instant::now() + Duration::from_secs(25);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        if std::time::Instant::now() >= until {
            return Err("timeout".into());
        }
        {
            let state = state.lock().map_err(|_| "read_failed")?;
            let live = state.sessions.get(id).ok_or("browser_session_not_found")?;
            if live.pending_origin.is_none() {
                if !live.approved.contains(&origin) {
                    return Err("permission_denied".into());
                }
                item.approved.insert(origin);
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    item.scope.require(app)
}

pub fn execute(
    app: &AppHandle,
    scope: &Scope,
    op: &str,
    args: &Value,
    cancel: &AtomicBool,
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
    let result = (|| {
        if op == "browser_navigate" {
            if let Some(url) = args["url"].as_str() {
                wait_for_origin(app, &mut item, id, url, cancel)?;
            }
        }
        if cli.daemon().as_ref() != Some(&item.daemon) {
            return Err("browser_session_not_found".into());
        }
        ops::run(app, &cli, &mut item, id, op, args, cancel)
    })();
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
    fn restart_only_restores_an_unambiguous_live_profile_under_the_original_grant() {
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
        let profile = Profile {
            engine: Engine::Chrome,
            id: "abcd0123".into(),
            label: "not persisted".into(),
            version: String::new(),
            extension_version: String::new(),
        };
        let file = tempfile::tempdir().unwrap();
        let path = file.path().join("grants.json");
        let mut state = State::default();
        assert!(browser_grant(&store, &context).is_none());
        store.allowed.insert("a".into());
        let first = browser_grant(&store, &context).unwrap();
        let update = |store: &mut Store, state: &mut State, choice: Option<bool>| {
            state.update(
                store,
                &path,
                context.clone(),
                first.clone(),
                Engine::Chrome,
                choice.map(|private| (profile.clone(), private)),
            )
        };
        let reload = || {
            let mut cold = Store::default();
            cold.activate(&path, context.clone()).unwrap();
            cold
        };
        update(&mut store, &mut state, Some(false)).unwrap();
        let other = Profile {
            engine: Engine::Edge,
            id: "bbbb1234".into(),
            ..profile.clone()
        };
        state
            .update(
                &mut store,
                &path,
                context.clone(),
                first.clone(),
                Engine::Edge,
                Some((other.clone(), false)),
            )
            .unwrap();
        assert_eq!(state.selected.len(), 2);
        let disk = std::fs::read_to_string(&path).unwrap();
        assert!(!disk.contains("not persisted"));
        assert!(serde_json::from_str::<Vec<Grant>>(&disk).is_ok());
        let mut cold = reload();
        let mut after = State::default();
        let connected = [profile.clone(), other.clone()];
        after.restore(&cold, &context, &connected);
        assert!(after.selected.is_empty()); // no live grant yet
        cold.allowed.insert("a".into());
        for different in [
            Context {
                device_id: "other".into(),
                ..context.clone()
            },
            Context {
                owner_id: "other".into(),
                ..context.clone()
            },
        ] {
            cold.context = Some(different.clone());
            after.restore(&cold, &different, &connected);
            assert!(after.selected.is_empty());
        }
        cold.context = Some(context.clone());
        after.restore(&cold, &context, &[profile.clone(), profile.clone()]);
        after.restore(
            &cold,
            &context,
            &[Profile {
                id: "ffffffff".into(),
                ..profile.clone()
            }],
        );
        after.restore(
            &cold,
            &context,
            &[Profile {
                engine: Engine::Edge,
                ..profile.clone()
            }],
        );
        assert!(after.selected.is_empty());
        after.restore(&cold, &context, &connected);
        assert_eq!(after.selected.len(), 2);
        cold.grants[0].revision += 1;
        after.clear_revoked_choice(&cold);
        after.restore(&cold, &context, &connected);
        assert!(after.selected.is_empty());
        assert!(update(&mut cold, &mut after, Some(false)).is_err());
        update(&mut store, &mut state, Some(true)).unwrap();
        let mut private = reload();
        private.allowed.insert("a".into());
        after.restore(&private, &context, &connected);
        assert_eq!(after.selected.len(), 1);
        assert!(after.selected[0].profile == other);
        update(&mut store, &mut state, Some(false)).unwrap();
        update(&mut store, &mut state, None).unwrap();
        let mut disconnected = reload();
        disconnected.allowed.insert("a".into());
        let mut after = State::default();
        after.restore(&disconnected, &context, &connected);
        assert_eq!(after.selected.len(), 1);
        assert!(after.selected[0].profile == other);
        store.grants[0].capabilities.browser = false;
        state.clear_revoked_choice(&store);
        assert!(state.selected.is_empty());
        assert!(update(&mut store, &mut state, Some(false)).is_err());
        store.grants.clear();
        store.persist(&path).unwrap();
        let mut revoked = reload();
        revoked.grants.push(Grant {
            connection_id: "b".into(),
            ..grant
        });
        revoked.allowed.insert("b".into());
        state.restore(&revoked, &context, &connected);
        assert!(state.selected.is_empty());
    }
}
