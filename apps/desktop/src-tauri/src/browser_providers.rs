use super::{
    choices, profiles, scan_profiles, start, Bsk, Engine, Profile, ProfileScan, Selection,
};
use crate::task_browser::Scope;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;

const OPERATIONS: &[&str] = &[
    "browser_status",
    "browser_session",
    "browser_navigate",
    "browser_observe",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Provider {
    Chrome,
    Edge,
}

impl Provider {
    pub fn id(self) -> &'static str {
        match self {
            Self::Chrome => "browserskill_chrome",
            Self::Edge => "browserskill_edge",
        }
    }

    fn row(self, status: &str, mode: Option<&str>) -> Value {
        let mut row = json!({"id":self.id(),"status":status,"operations":OPERATIONS});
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
        for provider in [Provider::Chrome, Provider::Edge] {
            if value.as_str() == Some(provider.id()) {
                return Ok(Some(provider));
            }
        }
    }
    Err("invalid_arguments".into())
}

fn matching_profile(selection: &Selection, connected: &[Profile]) -> bool {
    connected.iter().any(|profile| {
        profile.id == selection.profile.id && profile.engine == selection.profile.engine
    })
}

fn external_status(
    engine: Engine,
    selected: Option<&Selection>,
    connected: Result<&ProfileScan, &str>,
) -> &'static str {
    match connected {
        Err("browser_not_installed") => "not_installed",
        Err("unavailable") => "incompatible",
        Err(_) => "not_connected",
        Ok(scan) => {
            let connected = &scan.profiles;
            if selected.is_some_and(|selection| {
                selection.profile.engine == engine && matching_profile(selection, connected)
            }) {
                "ready"
            } else if connected.iter().any(|profile| profile.engine == engine) {
                // Upstream discovery cannot attest incognito access. Require a local selection
                // before a Bot opens a window on any connected browser profile.
                "needs_selection"
            } else if scan.incompatible.contains(&engine) {
                "incompatible"
            } else {
                "not_connected"
            }
        }
    }
}

fn external_row(
    engine: Engine,
    selected: Option<&Selection>,
    connected: Result<&ProfileScan, &str>,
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

// Windows owns its foreground service only for this app process. A restored
// grant can be used before the user next opens the browser settings.
fn task_cli(app: &AppHandle, scope: &Scope) -> Result<Bsk, &'static str> {
    scope.require(app).map_err(|_| "permission_denied")?;
    let cli = Bsk::installed(app)?;
    #[cfg(windows)]
    {
        cli.start_daemon().map_err(|error| match error {
            "browser_start_failed" => "browser_disconnected",
            other => other,
        })?;
        scope.require(app).map_err(|_| "permission_denied")?;
    }
    Ok(cli)
}

pub fn status(app: &AppHandle, scope: &Scope) -> Value {
    let scan = task_cli(app, scope).and_then(|cli| scan_profiles(&cli));
    let connected = scan.as_ref().map_err(|error| *error);
    let choices = choices(
        app,
        &scope.context,
        connected.map_or(&[], |s| s.profiles.as_slice()),
    );
    let providers = [Engine::Chrome, Engine::Edge].map(|engine| {
        external_row(
            engine,
            choices.iter().find(|s| s.profile.engine == engine),
            connected,
        )
    });
    let ready = providers.iter().any(|p| p["status"] == "ready");
    json!({"kind":"browser_status","installed":!matches!(scan,Err("browser_not_installed")),
        "daemonRunning":scan.is_ok(),"connected":ready,"browsers":[],"hint":"","providers":providers})
}

pub fn start_external(
    app: &AppHandle,
    scope: &Scope,
    requested: Provider,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    // Re-discover the daemon and the authorized profile. The failed start
    // has already cancelled its ticket.
    retry_disconnected(cancel, || {
        let cli = task_cli(app, scope)?;
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let daemon = cli.ready_daemon()?;
        let connected = profiles(&cli)?;
        let selected = choices(app, &scope.context, &connected)
            .into_iter()
            .find(|s| s.profile.engine.provider() == requested);
        let selected = selected_profile(selected, &connected, Some(requested))?;
        start::start(app, &cli, scope, &selected, daemon, cancel)
    })
}

pub(super) fn retry_disconnected<T>(
    cancel: &AtomicBool,
    mut attempt: impl FnMut() -> Result<T, String>,
) -> Result<T, String> {
    use std::time::{Duration, Instant};
    // The daemon can be ready before the extension has reattached.
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut delays = [200, 500, 1000, 1500].into_iter();
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        let result = attempt();
        if result.as_ref().err().map(String::as_str) != Some("browser_disconnected") {
            return result;
        }
        let Some(delay) = delays.next() else {
            return result;
        };
        if Instant::now() + Duration::from_millis(delay) >= deadline {
            return result;
        }
        for _ in 0..delay / 50 {
            if cancel.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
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
    fn retry_disconnected_open_waits_for_extension() {
        let cancel = AtomicBool::new(false);
        let mut results = [
            Err("browser_disconnected".into()),
            Err("browser_disconnected".into()),
            Ok("connected"),
        ]
        .into_iter();
        assert_eq!(
            retry_disconnected(&cancel, || results.next().unwrap()),
            Ok("connected")
        );
        for error in [
            "permission_denied",
            "cancelled",
            "invalid_arguments",
            "timeout",
        ] {
            let mut once = Some(Err(error.to_string()));
            assert_eq!(
                retry_disconnected::<()>(&cancel, || once.take().unwrap()),
                Err(error.into())
            );
        }
        cancel.store(true, Ordering::SeqCst);
        assert_eq!(
            retry_disconnected::<()>(&cancel, || panic!()),
            Err("cancelled".into())
        );
    }

    #[test]
    fn provider_only_selects_at_session_start() {
        assert!(requested(
            "browser_session",
            &json!({"action":"start","provider":"builtin"})
        )
        .is_err());
        let start = json!({"action":"start","provider":"browserskill_chrome"});
        assert_eq!(
            requested("browser_session", &start),
            Ok(Some(Provider::Chrome))
        );
        assert_eq!(
            requested(
                "browser_session",
                &json!({"action":"start","provider":"browserskill_edge"})
            ),
            Ok(Some(Provider::Edge))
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
            browser_name: "Chrome".into(),
            id: "private-profile".into(),
            label: String::new(),
            version: String::new(),
            extension_version: String::new(),
        };
        let mut scan = ProfileScan {
            profiles: vec![profile],
            ..Default::default()
        };
        let connected = &scan.profiles;
        assert_eq!(
            external_status(Engine::Chrome, None, Ok(&scan)),
            "needs_selection"
        );
        assert_eq!(
            external_status(Engine::Edge, None, Ok(&scan)),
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
        scan.incompatible = vec![Engine::Chrome, Engine::Edge];
        assert_eq!(
            external_status(Engine::Chrome, None, Ok(&scan)),
            "needs_selection"
        );
        assert_eq!(
            external_status(Engine::Edge, None, Ok(&scan)),
            "incompatible"
        );
    }
}
