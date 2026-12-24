use super::{chosen, profiles, start, Bsk, Engine, Profile, Selection};
use crate::task_browser::Scope;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;

const BUILTIN_OPERATIONS: &[&str] = &[
    "browser_status",
    "browser_session",
    "browser_navigate",
    "browser_observe",
    "browser_act",
    "browser_assist",
];
const BROWSERSKILL_OPERATIONS: &[&str] = &[
    "browser_status",
    "browser_session",
    "browser_navigate",
    "browser_observe",
    "browser_act",
    "browser_assist",
    "browser_tabs",
    "browser_wait",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    Builtin,
    Chrome,
    Edge,
}

impl Provider {
    pub fn id(self) -> &'static str {
        match self {
            Self::Builtin => "builtin",
            Self::Chrome => "browserskill_chrome",
            Self::Edge => "browserskill_edge",
        }
    }

    fn operations(self) -> &'static [&'static str] {
        match self {
            Self::Builtin => BUILTIN_OPERATIONS,
            _ => BROWSERSKILL_OPERATIONS,
        }
    }

    fn row(self, status: &str, mode: Option<&str>) -> Value {
        let mut row = json!({"id":self.id(),"status":status,"operations":self.operations()});
        if let Some(mode) = mode.filter(|_| status == "ready") {
            row["sessionMode"] = json!(mode);
        }
        row
    }
}

pub fn requested(operation: &str, args: &Value) -> Result<Option<Provider>, String> {
    let Some(value) = args.get("provider") else {
        return Ok(None);
    };
    if operation == "browser_session" && args["action"] == "start" {
        for provider in [Provider::Builtin, Provider::Chrome, Provider::Edge] {
            if value.as_str() == Some(provider.id()) {
                return Ok(Some(provider));
            }
        }
    }
    Err("invalid_request".into())
}

fn matching_profile(selection: &Selection, connected: &[Profile]) -> bool {
    connected.iter().any(|profile| {
        profile.id == selection.profile.id && profile.engine == selection.profile.engine
    })
}

fn external_status(
    engine: Engine,
    selected: Option<&Selection>,
    connected: Result<&[Profile], &str>,
) -> &'static str {
    match connected {
        Err("browser_not_installed") => "not_installed",
        Err("unavailable") => "incompatible",
        Err(_) => "not_connected",
        Ok(connected) => {
            if selected.is_some_and(|selection| {
                selection.profile.engine == engine && matching_profile(selection, connected)
            }) {
                "ready"
            } else if connected.iter().any(|profile| profile.engine == engine) {
                // Upstream discovery cannot attest incognito access. Require a local selection
                // before a Bot opens a window on any connected browser profile.
                "needs_selection"
            } else {
                "not_connected"
            }
        }
    }
}

fn external_row(
    engine: Engine,
    selected: Option<&Selection>,
    connected: Result<&[Profile], &str>,
) -> Value {
    let mode = selected
        .filter(|selection| selection.profile.engine == engine)
        .map(|selection| {
            if selection.private {
                "private"
            } else {
                "signed_in"
            }
        });
    engine
        .provider()
        .row(external_status(engine, selected, connected), mode)
}

pub fn status(app: &AppHandle, scope: &Scope) -> Value {
    let selected = chosen(app, &scope.context);
    let cli = Bsk::installed(app);
    let running = cli.as_ref().is_ok_and(|cli| cli.daemon().is_some());
    let connected = cli.and_then(|cli| profiles(&cli));
    status_result(
        selected.as_ref(),
        connected.as_deref().map_err(|e| *e),
        running,
    )
}

fn status_result(
    selected: Option<&Selection>,
    connected: Result<&[Profile], &str>,
    running: bool,
) -> Value {
    let providers = [
        Provider::Builtin.row("ready", Some("private")),
        external_row(Engine::Chrome, selected, connected),
        external_row(Engine::Edge, selected, connected),
    ];
    // Legacy fields describe the route a session without an explicit provider would take.
    let Some(choice) = selected else {
        return json!({"kind":"browser_status","installed":true,"daemonRunning":true,"connected":true,
            "browsers":[{"name":if cfg!(windows) { "WebView2" } else { "WebKit" },"version":"","extensions":0}],
            "hint":"Yonder desktop task browser","preferredProvider":Provider::Builtin.id(),"providers":providers});
    };
    let engine = choice.profile.engine;
    let status = external_status(engine, selected, connected);
    let hint = match status {
        "ready" => "BrowserSkill Agent Window for the explicitly selected profile",
        "incompatible" => "The selected browser requires a compatible BrowserSkill version.",
        "not_installed" => "BrowserSkill is missing on this device.",
        "needs_selection" => "Select a connected profile for this browser on the device.",
        _ => "Reconnect the selected browser on the device.",
    };
    let browser = (status == "ready")
        .then(|| json!({"name":engine,"version":choice.profile.version,"extensions":1}));
    json!({"kind":"browser_status","installed":status != "not_installed","daemonRunning":running,
        "connected":browser.is_some(),"browsers":browser.as_slice(),"hint":hint,
        "preferredProvider":engine.provider().id(),"providers":providers})
}

pub fn start_external(
    app: &AppHandle,
    scope: &Scope,
    requested: Option<Provider>,
    cancel: &AtomicBool,
) -> Result<Option<Value>, String> {
    scope.require(app)?;
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    let selected = chosen(app, &scope.context).filter(|selection| {
        requested.is_none_or(|provider| selection.profile.engine.provider() == provider)
    });
    if requested.is_none() && selected.is_none() {
        return Ok(None);
    }
    // Only the absence of a choice permits the caller to use the built-in browser.
    let cli = Bsk::installed(app)?;
    let daemon = cli.ready_daemon()?;
    let connected = profiles(&cli)?;
    let selected = selected_profile(selected, &connected, requested)?;
    start::start(app, &cli, scope, &selected, daemon, cancel).map(Some)
}

fn selected_profile(
    selected: Option<Selection>,
    connected: &[Profile],
    requested: Option<Provider>,
) -> Result<Selection, &'static str> {
    selected
        .filter(|selection| matching_profile(selection, connected))
        .ok_or_else(|| {
            if connected
                .iter()
                .any(|profile| Some(profile.engine.provider()) == requested)
            {
                "permission_denied"
            } else {
                "browser_disconnected"
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_only_selects_at_session_start() {
        let start = json!({"action":"start","provider":"browserskill_chrome"});
        assert_eq!(
            requested("browser_session", &start),
            Ok(Some(Provider::Chrome))
        );
        assert!(requested("browser_navigate", &start).is_err());
        assert!(requested(
            "browser_session",
            &json!({"action":"stop","provider":"builtin"})
        )
        .is_err());
        assert!(requested(
            "browser_session",
            &json!({"action":"start","provider":"unknown"})
        )
        .is_err());
        assert_eq!(
            requested("browser_session", &json!({"action":"start"})),
            Ok(None)
        );
    }

    #[test]
    fn a_connected_profile_is_not_automatically_authorized() {
        let profile = Profile {
            engine: Engine::Chrome,
            id: "private-profile".into(),
            label: String::new(),
            version: String::new(),
            extension_version: String::new(),
        };
        let connected = &[profile];
        assert_eq!(
            external_status(Engine::Chrome, None, Ok(connected)),
            "needs_selection"
        );
        assert_eq!(
            external_status(Engine::Edge, None, Ok(connected)),
            "not_connected"
        );
        assert_eq!(
            external_status(Engine::Chrome, None, Err("unavailable")),
            "incompatible"
        );
        assert_eq!(
            selected_profile(None, connected, Some(Provider::Chrome)).err(),
            Some("permission_denied")
        );
        assert_eq!(
            selected_profile(None, connected, Some(Provider::Edge)).err(),
            Some("browser_disconnected")
        );
    }

    #[test]
    fn only_a_matching_profile_is_ready_and_exposes_the_session_mode() {
        let chrome = Profile {
            engine: Engine::Chrome,
            id: "p1".into(),
            label: "P1".into(),
            version: "1".into(),
            extension_version: "1".into(),
        };
        let edge = Profile {
            engine: Engine::Edge,
            ..chrome.clone()
        };
        let selected = Selection {
            context: crate::local_files_store::Context {
                owner_id: "o".into(),
                device_id: "d".into(),
                session_id: "s".into(),
            },
            profile: chrome.clone(),
            private: true,
        };
        let other = status_result(Some(&selected), Ok(&[edge]), true);
        assert_eq!(other["providers"][2]["status"], "needs_selection");
        assert!(other["providers"][2].get("sessionMode").is_none());
        assert_eq!(other["preferredProvider"], Provider::Chrome.id());
        assert_eq!(other["connected"], false);
        assert_eq!(other["browsers"], json!([]));

        let incompatible = status_result(Some(&selected), Err("unavailable"), true);
        assert_eq!(incompatible["providers"][1]["status"], "incompatible");
        assert!(incompatible["providers"][1].get("sessionMode").is_none());
        assert_eq!(incompatible["connected"], false);
        assert_eq!(incompatible["daemonRunning"], true);
        assert_eq!(incompatible["preferredProvider"], Provider::Chrome.id());

        let ready = status_result(Some(&selected), Ok(&[chrome]), true);
        assert_eq!(ready["providers"][1]["status"], "ready");
        assert_eq!(ready["providers"][1]["sessionMode"], "private");
        assert_eq!(ready["connected"], true);
        assert_eq!(ready["browsers"][0]["name"], "chrome");

        let builtin = status_result(None, Err("browser_not_installed"), false);
        assert_eq!(builtin["connected"], true);
        assert_eq!(builtin["preferredProvider"], Provider::Builtin.id());
    }
}
