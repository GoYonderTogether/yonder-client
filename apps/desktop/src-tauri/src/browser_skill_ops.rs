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

fn authorize_page(app: &AppHandle, session: &mut Session, url: &str) -> Result<(), String> {
    if blank(url) {
        return Ok(());
    }
    let origin = web_url(app, url)
        .ok_or("permission_denied")?
        .origin()
        .ascii_serialization();
    if session.approved.contains(&origin) {
        return Ok(());
    }
    session.pending_origin = Some(origin);
    session.forget_observation();
    Err("permission_denied".into())
}

fn refresh(app: &AppHandle, session: &mut Session, tab: &Tab) -> Result<(), String> {
    authorize_page(app, session, &tab.url)?;
    session.pending_origin = None;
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
    session: &mut Session,
    tab: &Tab,
    cancel: &AtomicBool,
) -> Result<Option<Observation>, String> {
    if blank(&tab.url) {
        return Ok(None);
    }
    authorize_page(app, session, &tab.url)?;
    let (observation, _) = synchronize(cli, session, tab, cancel, Instant::now() + QUICK)?;
    let current = tabs(cli, &session.upstream, cancel)?
        .into_iter()
        .find(|current| current.id == tab.id)
        .ok_or("browser_session_not_found")?;
    authorize_page(app, session, &current.url)?;
    if current.url != tab.url || current.active != tab.active {
        return Err("operation_failed".into());
    }
    if observation.id.is_none() {
        return Err("permission_denied".into());
    }
    Ok(Some(observation))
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
    let tab = owned_tab(cli, session, cancel)?;
    let tab_id = tab.id.to_string();
    if op == "browser_navigate" {
        let (program, url) = match (&args["direction"], &args["url"]) {
            (Value::Null, Value::String(url)) if web_url(app, url).is_some() => {
                authorize_page(app, session, url)?;
                ("navigate", Some(url.as_str()))
            }
            (Value::String(direction), Value::Null) if !blank(&tab.url) => {
                let program = match direction.as_str() {
                    "back" => "navigate-back",
                    "forward" => "navigate-forward",
                    "reload" => "reload",
                    _ => return Err("permission_denied".into()),
                };
                (program, None)
            }
            _ => return Err("permission_denied".into()),
        };
        session.forget_observation();
        let context = mutation_context(app, cli, session, &tab, cancel)?;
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
        cli.json(&argv, Duration::from_secs(15), Some(cancel))?;
        let current = owned_tab(cli, session, cancel)?;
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
