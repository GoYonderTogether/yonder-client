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
    let connected = Bsk::installed(app).and_then(|cli| profiles(&cli));
    let connected = connected.as_deref().map_err(|error| *error);
    let providers = [
        Provider::Builtin.row("ready", Some("private")),
        external_row(Engine::Chrome, selected.as_ref(), connected),
        external_row(Engine::Edge, selected.as_ref(), connected),
    ];
    let selected = selected.filter(|selection| {
        external_status(selection.profile.engine, Some(selection), connected) == "ready"
    });
    let (preferred, browser, hint) = match selected {
        Some(choice) => (
            choice.profile.engine.provider(),
            json!({"name":choice.profile.engine,"version":choice.profile.version,"extensions":1}),
            "BrowserSkill Agent Window for the explicitly selected profile",
        ),
        None => (
            Provider::Builtin,
            json!({"name":if cfg!(windows) { "WebView2" } else { "WebKit" },"version":"","extensions":0}),
            "Yonder desktop task browser",
        ),
    };
    json!({"kind":"browser_status","installed":true,"daemonRunning":true,"connected":true,
        "browsers":[browser],"hint":hint,"preferredProvider":preferred.id(),"providers":providers})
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
    let ready: Result<_, &'static str> = (|| {
        let cli = Bsk::installed(app)?;
        let daemon = cli.ready_daemon()?;
        let connected = profiles(&cli)?;
        let selected = selected_profile(selected, &connected, requested)?;
        Ok((cli, daemon, selected))
    })();
    let (cli, daemon, selected) = match ready {
        Ok(ready) => ready,
        Err(_) if requested.is_none() => return Ok(None),
        Err(error) => return Err(error.into()),
    };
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
}
