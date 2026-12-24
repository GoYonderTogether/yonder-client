use crate::task_browser::Scope;
use serde_json::{json, Value};
use tauri::AppHandle;

const BUILTIN_OPERATIONS: &[&str] = &[
    "browser_status",
    "browser_session",
    "browser_navigate",
    "browser_observe",
    "browser_act",
    "browser_assist",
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

    fn row(self, status: &str, mode: Option<&str>) -> Value {
        let mut row = json!({"id":self.id(),"status":status,"operations":BUILTIN_OPERATIONS});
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
        if value.as_str() == Some(Provider::Builtin.id()) {
            return Ok(Some(Provider::Builtin));
        }
        if matches!(
            value.as_str(),
            Some("browserskill_chrome" | "browserskill_edge")
        ) {
            return Err("unavailable".into());
        }
    }
    Err("invalid_request".into())
}

pub(crate) fn builtin_status() -> Value {
    let browser = json!({
        "name": if cfg!(windows) { "WebView2" } else { "WebKit" },
        "version": "",
        "extensions": 0,
    });
    json!({
        "kind": "browser_status",
        "installed": true,
        "daemonRunning": true,
        "connected": true,
        "browsers": [browser],
        "hint": "Yonder desktop task browser",
        "preferredProvider": Provider::Builtin.id(),
        "providers": [Provider::Builtin.row("ready", Some("private"))],
    })
}

pub fn status(_app: &AppHandle, _scope: &Scope) -> Value {
    builtin_status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_only_selects_builtin_at_session_start() {
        assert_eq!(
            requested(
                "browser_session",
                &json!({"action":"start","provider":"builtin"})
            ),
            Ok(Some(Provider::Builtin))
        );
        assert_eq!(
            requested(
                "browser_session",
                &json!({"action":"start","provider":"browserskill_chrome"})
            ),
            Err("unavailable".into())
        );
        assert_eq!(
            requested(
                "browser_session",
                &json!({"action":"start","provider":"browserskill_edge"})
            ),
            Err("unavailable".into())
        );
        assert!(requested(
            "browser_navigate",
            &json!({"action":"start","provider":"builtin"})
        )
        .is_err());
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
    fn status_reports_only_self_contained_builtin_browser() {
        let value = builtin_status();
        assert_eq!(value["kind"], "browser_status");
        assert_eq!(value["installed"], true);
        assert_eq!(value["daemonRunning"], true);
        assert_eq!(value["connected"], true);
        assert_eq!(value["preferredProvider"], "builtin");
        assert_eq!(
            value["browsers"][0]["name"],
            if cfg!(windows) { "WebView2" } else { "WebKit" }
        );
        let providers = value["providers"].as_array().unwrap();
        assert_eq!(providers.len(), 1);
        assert_eq!(providers[0]["id"], "builtin");
        assert_eq!(providers[0]["status"], "ready");
        assert_eq!(providers[0]["sessionMode"], "private");
    }
}
