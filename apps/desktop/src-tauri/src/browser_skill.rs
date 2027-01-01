use crate::local_files_store::{selection_token, Context, LocalFilesState, Store};
use crate::task_browser::Scope;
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
    browser_name: String,
    id: String,
    label: String,
    version: String,
    extension_version: String,
}

impl Profile {
    // The UI and persisted choice include the brand; bsk routes by raw instance ID only.
    fn instance_id(&self) -> &str {
        self.id.rsplit(':').next().unwrap_or_default()
    }
}

fn discovered_browser(row: &Value) -> Option<(Engine, &str)> {
    let name = row["browser_name"].as_str()?.trim();
    match name.to_ascii_lowercase().as_str() {
        "chrome" | "google chrome" => Some((Engine::Chrome, "Chrome")),
        "edge" | "microsoft edge" => Some((Engine::Edge, "Edge")),
        // bsk sends browser_name, not an engine enum. Its Firefox backend uses a
        // different control path. Only an explicit live extension choice can bind a new brand.
        "firefox" | "mozilla firefox" | "safari" | "unknown" | "builtin" => None,
        _ if !name.is_empty()
            && name.len() <= 64
            && name
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '.')) =>
        {
            Some((Engine::Chrome, name))
        }
        _ => None,
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Selection {
    context: Context,
    grant: (String, u64),
    profile: Profile,
    private: bool,
    token: String,
}

#[derive(Clone)]
struct Session {
    scope: Scope,
    engine: Engine,
    selection_token: String,
    upstream: String,
    daemon: Daemon,
    owned_tabs: HashSet<i64>,
    refs: HashMap<String, String>,
    observation: Option<Observation>,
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
        let Some((engine, browser_name)) = discovered_browser(row) else {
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
                browser_name: browser_name.into(),
                id: match browser_name {
                    "Chrome" | "Edge" => id.into(),
                    _ => format!("{browser_name}:{id}"),
                },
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
fn discovered_chromium_profiles_are_brand_bound_and_duplicate_ids_never_route() {
    let scan = parse_profiles(&[
        json!({"browser_name":"Brave","instance_id":"abcd0123","extension_version":"0.7.1"}),
        json!({"browser_name":"Arc","instance_id":"shared","extension_version":"0.7.1"}),
        json!({"browser_name":"Chrome","instance_id":"shared","extension_version":"0.7.1"}),
        json!({"browser_name":"Firefox","instance_id":"unknown","extension_version":"0.7.1"}),
        json!({"browser_name":"Other","instance_id":"test","extension_version":"0.7.1"}),
    ]);
    assert_eq!(scan.profiles.len(), 2);
    let profile = &scan.profiles[0];
    assert_eq!(json!(profile)["browserName"], "Brave");
    assert_eq!(profile.id, "Brave:abcd0123");
    assert_eq!(profile.instance_id(), "abcd0123");
    assert!(persistent_id(&profile.id));
    assert!(!persistent_id(&scan.profiles[1].id));
    assert!(scan.unavailable.contains(&Engine::Chrome));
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
            && selected.iter().any(|s| {
                s.profile.engine == session.engine
                    && s.context == session.scope.context
                    && s.token == session.selection_token
            })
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
            let key = engine.provider().id();
            let (Some(id), Some(token)) = (saved.ids.get(key), saved.tokens.get(key)) else {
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
                    token: token.clone(),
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
        let key = engine.provider().id();
        let selected = choice
            .map(|(profile, private)| {
                let previous = self.selected.iter().find(|s| {
                    s.grant == grant
                        && s.context == context
                        && s.profile.engine == engine
                        && s.profile.id == profile.id
                        && s.private == private
                });
                let token = match previous {
                    Some(old) => old.token.clone(),
                    None => selection_token()?,
                };
                Ok::<_, String>(Selection {
                    context,
                    grant: grant.clone(),
                    profile,
                    private,
                    token,
                })
            })
            .transpose()?;
        let previous = grants
            .browser_profiles
            .get(&grant)
            .cloned()
            .unwrap_or_default();
        let saved = grants.browser_profiles.entry(grant.clone()).or_default();
        saved.ids.remove(key);
        saved.tokens.remove(key);
        if let Some(selection) = selected
            .as_ref()
            .filter(|s| !s.private && persistent_id(&s.profile.id))
        {
            saved.ids.insert(key.into(), selection.profile.id.clone());
            saved.tokens.insert(key.into(), selection.token.clone());
        }
        if *saved != previous {
            if let Err(error) = grants.persist(file) {
                grants.browser_profiles.insert(grant, previous);
                return Err(error);
            }
        }
        self.selected.retain(|old| old.profile.engine != engine);
        if let Some(selected) = selected {
            self.selected.push(selected);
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
    let id = id.rsplit(':').next().unwrap_or_default();
    id.len() == 8
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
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
        .filter(|id| id.starts_with("bsk-session-"))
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
    // Navigation checks daemon identity on every attempt, including recovery.
    let result = if op != "browser_navigate" && cli.daemon().as_ref() != Some(&item.daemon) {
        Err("browser_session_not_found".into())
    } else {
        ops::run(app, &cli, &mut item, id, op, args, cancel)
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
        state.sessions.insert(id.into(), item);
    }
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
            browser_name: "Chrome".into(),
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
        let token = state.selected[0].token.clone();
        assert!(crate::local_files_store::valid_selection_token(&token));
        update(&mut store, &mut state, Some(false)).unwrap();
        assert_eq!(state.selected[0].token, token);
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
        assert_eq!(
            after
                .selected
                .iter()
                .find(|s| s.profile.engine == Engine::Chrome)
                .unwrap()
                .token,
            token
        );
        let scope = Scope {
            context: context.clone(),
            connection: grant.connection_id.clone(),
            revision: grant.revision,
            conversation: "conversation".into(),
            bot: "bot".into(),
            task: Some("run_browser".into()),
        };
        assert!(scope.allowed(&cold));
        cold.allowed.remove(&grant.connection_id);
        assert!(!scope.allowed(&cold));
        cold.allowed.insert(grant.connection_id.clone());
        cold.grants[0].revision += 1;
        assert!(!scope.allowed(&cold));
        after.clear_revoked_choice(&cold);
        after.restore(&cold, &context, &connected);
        assert!(after.selected.is_empty());
        assert!(update(&mut cold, &mut after, Some(false)).is_err());
        update(&mut store, &mut state, Some(true)).unwrap();
        let private_token = &state.selected.last().unwrap().token;
        assert_ne!(private_token, &token);
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains(private_token));
        let mut private = reload();
        private.allowed.insert("a".into());
        after.restore(&private, &context, &connected);
        assert_eq!(after.selected.len(), 1);
        assert!(after.selected[0].profile == other);
        update(&mut store, &mut state, Some(false)).unwrap();
        let next_token = state.selected.last().unwrap().token.clone();
        assert_ne!(next_token, token);
        state
            .update(
                &mut store,
                &path,
                context.clone(),
                first.clone(),
                Engine::Chrome,
                Some((
                    Profile {
                        id: "ff001122".into(),
                        ..profile.clone()
                    },
                    false,
                )),
            )
            .unwrap();
        assert_ne!(state.selected.last().unwrap().token, next_token);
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
