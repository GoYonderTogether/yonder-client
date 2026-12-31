use super::{clipped, Bsk, Observation, Session, QUICK};
use crate::task_browser::{page_url, web_url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub struct Tab {
    pub id: i64,
    pub url: String,
    title: String,
    pub(super) active: bool,
}

#[derive(Deserialize)]
struct RawTab {
    tab_id: i64,
    #[serde(default)]
    url: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    active: bool,
    scope: String,
}

pub fn tabs(cli: &Bsk, upstream: &str, cancel: &AtomicBool) -> Result<Vec<Tab>, String> {
    tabs_for(cli, upstream, cancel, QUICK)
}

pub fn tabs_for(
    cli: &Bsk,
    upstream: &str,
    cancel: &AtomicBool,
    timeout: Duration,
) -> Result<Vec<Tab>, String> {
    let reply = cli.json(
        &["tab", "list", "--session", upstream, "--scope", "agent"],
        timeout,
        Some(cancel),
    )?;
    let rows: Vec<RawTab> =
        serde_json::from_value(reply["tabs"].clone()).map_err(|_| "operation_failed")?;
    Ok(rows
        .into_iter()
        .filter(|row| row.tab_id > 0 && row.scope == "agent")
        .map(|row| Tab {
            id: row.tab_id,
            url: row.url,
            title: row.title,
            active: row.active,
        })
        .collect())
}

pub fn blank(url: &str) -> bool {
    url.is_empty() || url == "about:blank"
}

pub(super) fn owned_tab(cli: &Bsk, session: &Session, cancel: &AtomicBool) -> Result<Tab, String> {
    tabs(cli, &session.upstream, cancel)?
        .into_iter()
        .find(|tab| tab.active && session.owned_tabs.contains(&tab.id))
        .ok_or_else(|| "browser_session_not_found".into())
}

fn validate_page(app: &AppHandle, url: &str) -> Result<(), String> {
    if blank(url) || web_url(app, url).is_some() {
        Ok(())
    } else {
        Err("permission_denied".into())
    }
}

fn refresh(app: &AppHandle, session: &mut Session, tab: &Tab) -> Result<(), String> {
    validate_page(app, &tab.url)?;
    session.url = page_url(&tab.url);
    session.title = clipped(&tab.title, 500);
    Ok(())
}

fn guard_same_page(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    tab: &Tab,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let current = owned_tab(cli, session, cancel)?;
    refresh(app, session, &current)?;
    if current.id != tab.id || current.url != tab.url {
        return Err("operation_failed".into());
    }
    Ok(())
}

fn mutation_context(
    app: &AppHandle,
    cli: &Bsk,
    session: &Session,
    tab: &Tab,
    cancel: &AtomicBool,
) -> Result<Option<Observation>, String> {
    if blank(&tab.url) {
        return Ok(None);
    }
    validate_page(app, &tab.url)?;
    let (observation, _) = synchronize(cli, session, tab, cancel, Instant::now() + QUICK)?;
    let current = tabs(cli, &session.upstream, cancel)?
        .into_iter()
        .find(|current| current.id == tab.id)
        .ok_or("browser_session_not_found")?;
    validate_page(app, &current.url)?;
    if current.url != tab.url || current.active != tab.active {
        return Err("operation_failed".into());
    }
    if observation.id.is_none() {
        return Err("permission_denied".into());
    }
    Ok(Some(observation))
}

fn navigation(args: &Value) -> Result<(&'static str, Option<&str>), &'static str> {
    fn field(value: &Value) -> Result<&str, &'static str> {
        match value {
            Value::Null => Ok(""),
            Value::String(text) => Ok(text.trim()),
            _ => Err("invalid_arguments"),
        }
    }
    match (field(&args["direction"])?, field(&args["url"])?) {
        ("", url) if !url.is_empty() => Ok(("navigate", Some(url))),
        ("back", "") => Ok(("navigate-back", None)),
        ("forward", "") => Ok(("navigate-forward", None)),
        ("reload", "") => Ok(("reload", None)),
        _ => Err("invalid_arguments"),
    }
}

fn navigate_with_recovery(
    cancel: &AtomicBool,
    url: Option<&str>,
    mut owned: impl FnMut() -> Result<Tab, String>,
    mut send: impl FnMut(&Tab) -> Result<(), String>,
) -> Result<Tab, String> {
    let mut original: Option<Tab> = None;
    let mut acknowledged = false;
    super::providers::retry_disconnected(cancel, || {
        let tab = owned()?;
        if let Some(previous) = &original {
            if tab.id != previous.id {
                return Err("browser_session_not_found".into());
            }
            // A lost reply may hide a completed navigation. Never replay history
            // or overwrite a tab that has moved elsewhere.
            if acknowledged || (url == Some(tab.url.as_str()) && tab.url != previous.url) {
                return Ok(tab);
            }
            if url.is_none() || tab.url != previous.url || url == Some(previous.url.as_str()) {
                return Err("operation_failed".into());
            }
        }
        if url.is_none() && blank(&tab.url) {
            return Err("invalid_arguments".into());
        }
        let id = tab.id;
        let result = send(&tab);
        original = Some(tab);
        result?;
        acknowledged = true;
        let current = owned()?;
        if current.id != id {
            return Err("browser_session_not_found".into());
        }
        Ok(current)
    })
}

pub fn run(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    id: &str,
    op: &str,
    args: &Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    if op == "browser_session" && args["action"] == "stop" {
        cli.json(
            &["session", "stop", &session.upstream],
            Duration::from_secs(12),
            Some(cancel),
        )?;
        return Ok(json!({"kind":"browser_session","sessionId":id,"sessions":[]}));
    }
    if op == "browser_navigate" {
        let (program, url) = navigation(args)?;
        if url.is_some_and(|value| web_url(app, value).is_none()) {
            return Err("invalid_arguments".into());
        }
        session.forget_observation();
        let current = navigate_with_recovery(
            cancel,
            url,
            || {
                session.scope.require(app)?;
                if cli.ready_daemon()? != session.daemon {
                    return Err("browser_session_not_found".into());
                }
                owned_tab(cli, session, cancel)
            },
            |tab| {
                let context = mutation_context(app, cli, session, tab, cancel)?;
                let tab_id = tab.id.to_string();
                let wait = if args["waitUntil"] == "domcontentloaded" {
                    "domcontentloaded"
                } else {
                    "load"
                };
                let mut argv = vec![
                    program,
                    "--session",
                    &session.upstream,
                    "--tab-id",
                    &tab_id,
                    "--wait-until",
                    wait,
                    "--timeout",
                    "12s",
                ];
                argv.extend(url);
                if let Some(context) = &context {
                    argv.extend([
                        "--context",
                        &context.context,
                        "--observation",
                        context.id.as_deref().ok_or("permission_denied")?,
                    ]);
                }
                cli.json(&argv, Duration::from_secs(15), Some(cancel))
                    .map(|_| ())
                    .map_err(String::from)
            },
        )?;
        refresh(app, session, &current)?;
        // Echo only the exact URL the caller already sent. Redirect details and
        // URL parameters from the browser never become a navigation receipt.
        let receipt = match url {
            Some(requested) if requested == current.url => requested,
            Some(_) => return Err("operation_failed".into()),
            None => session.url.as_str(),
        };
        return Ok(json!({"kind":"browser_navigate","url":receipt,"title":session.title}));
    }
    let tab = owned_tab(cli, session, cancel)?;
    refresh(app, session, &tab)?;
    if blank(&tab.url) {
        return Err("permission_denied".into());
    }
    match op {
        "browser_observe" => observe(app, cli, session, &tab, args, cancel),
        _ => Err("permission_denied".into()),
    }
}

#[path = "browser_listing.rs"]
mod listing;
#[path = "browser_skill_observe.rs"]
mod observation;
use observation::{observe, synchronize};

#[test]
fn navigation_accepts_empty_optional_fields_but_not_conflicts() {
    let url = "https://example.org";
    assert_eq!(
        navigation(&json!({"direction":" ", "url":format!(" {url} ")})),
        Ok(("navigate", Some(url)))
    );
    assert_eq!(
        navigation(&json!({"direction":"back", "url":null})),
        Ok(("navigate-back", None))
    );
    for args in [
        json!({}),
        json!({"url":" "}),
        json!({"url":42}),
        json!({"url":url,"direction":"reload"}),
    ] {
        assert_eq!(navigation(&args), Err("invalid_arguments"));
    }
}

#[test]
fn navigate_recovers_owned_handle_without_replaying_completed_requests() {
    let target = "https://example.org/";
    let tab = |id, url: &str| {
        Ok(Tab {
            id,
            url: url.into(),
            title: String::new(),
            active: true,
        })
    };
    let disconnected = || Err("browser_disconnected".to_owned());
    let blank = || tab(1, "about:blank");
    let done = || tab(1, target);
    assert_eq!(
        navigate_with_recovery(&AtomicBool::new(false), None, blank, |_| panic!())
            .err()
            .as_deref(),
        Some("invalid_arguments")
    );
    for (reads, first_send, sends, expected) in [
        (vec![disconnected(), blank(), done()], Ok(()), 1, None),
        (
            vec![blank(), blank(), done()],
            Err("browser_disconnected".into()),
            2,
            None,
        ),
        (
            vec![blank(), done()],
            Err("browser_disconnected".into()),
            1,
            None,
        ),
        (vec![blank(), disconnected(), done()], Ok(()), 1, None),
        (
            vec![blank(), tab(2, target)],
            Err("browser_disconnected".into()),
            1,
            Some("browser_session_not_found"),
        ),
        (
            vec![blank(), tab(1, "https://other.org/")],
            Err("browser_disconnected".into()),
            1,
            Some("operation_failed"),
        ),
    ] {
        let mut reads = reads.into_iter();
        let mut count = 0;
        let result = navigate_with_recovery(
            &AtomicBool::new(false),
            Some(target),
            || reads.next().unwrap(),
            |_| {
                count += 1;
                if count == 1 {
                    first_send.clone()
                } else {
                    Ok(())
                }
            },
        );
        assert_eq!(count, sends);
        assert_eq!(
            result.map(|t| t.url),
            expected.map_or_else(|| Ok(target.to_owned()), |e| Err(e.to_owned()))
        );
    }
}
