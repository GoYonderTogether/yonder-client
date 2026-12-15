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
    if op == "browser_tabs" {
        return edit_tabs(app, cli, session, args, cancel);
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
        return Ok(json!({"kind":"browser_navigate","url":session.url,"title":session.title}));
    }
    refresh(app, session, &tab)?;
    if blank(&tab.url) {
        return Err("permission_denied".into());
    }
    match op {
        "browser_observe" => observe(app, cli, session, &tab, args, cancel),
        "browser_act" => act(app, cli, session, &tab, args, cancel),
        "browser_wait" => wait(app, cli, session, &tab, args, cancel),
        "browser_assist" => {
            let reason = args["reason"]
                .as_str()
                .filter(|reason| !reason.trim().is_empty() && reason.len() <= 500)
                .ok_or("permission_denied")?;
            let prompt = format!("--prompt={reason}");
            session.forget_observation();
            let reply = cli.json(
                &[
                    "request-help",
                    "--session",
                    &session.upstream,
                    "--tab-id",
                    &tab_id,
                    &prompt,
                    "--timeout",
                    "5m",
                ],
                Duration::from_secs(308),
                Some(cancel),
            )?;
            let status = match reply["outcome"].as_str() {
                Some("continued") => "returned",
                Some("cancelled") => "declined",
                Some("timed_out") => "timed_out",
                Some("disabled") => return Err("unavailable".into()),
                _ => return Err("operation_failed".into()),
            };
            if let Ok(current) = owned_tab(cli, session, cancel) {
                let _ = refresh(app, session, &current);
            }
            let mut result = json!({"kind":"browser_assist","sessionId":id,"status":status});
            if status == "returned" {
                if let Some(note) = reply["note"]
                    .as_str()
                    .filter(|note| !note.trim().is_empty() && note.len() <= 500)
                {
                    result["note"] = json!(note);
                }
            }
            Ok(result)
        }
        _ => Err("permission_denied".into()),
    }
}

fn edit_tabs(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    args: &Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let action = args["action"].as_str().ok_or("permission_denied")?;
    let tab_id = match action {
        "list" => None,
        "create" => {
            if session.owned_tabs.len() >= 8 {
                return Err("operation_failed".into());
            }
            let url = args["url"].as_str().unwrap_or("about:blank");
            if url.is_empty() {
                return Err("permission_denied".into());
            }
            authorize_page(app, session, url)?;
            let reply = cli.json(
                &[
                    "tab",
                    "create",
                    "--session",
                    &session.upstream,
                    "--url",
                    url,
                    "--no-active",
                ],
                QUICK,
                Some(cancel),
            )?;
            let id = reply["tab_id"]
                .as_i64()
                .filter(|id| *id > 0)
                .ok_or("operation_failed")?;
            session.owned_tabs.insert(id);
            Some(id)
        }
        "close" | "select" => {
            let id = args["tabId"]
                .as_i64()
                .filter(|id| session.owned_tabs.contains(id))
                .ok_or("permission_denied")?;
            let target = tabs(cli, &session.upstream, cancel)?
                .into_iter()
                .find(|tab| tab.id == id)
                .ok_or("browser_session_not_found")?;
            if action == "select" {
                authorize_page(app, session, &target.url)?;
            }
            let context = if action == "close" {
                mutation_context(app, cli, session, &target, cancel)?
            } else {
                None
            };
            let id_text = id.to_string();
            let mut argv = vec!["tab", action, &id_text, "--session", &session.upstream];
            if let Some(context) = &context {
                argv.extend([
                    "--context",
                    &context.context,
                    "--observation",
                    context.id.as_deref().ok_or("permission_denied")?,
                ]);
            }
            cli.json(&argv, QUICK, Some(cancel))?;
            session.forget_observation();
            if action == "close" {
                session.owned_tabs.remove(&id);
            }
            Some(id)
        }
        _ => return Err("permission_denied".into()),
    };
    let rows = tabs(cli, &session.upstream, cancel)?;
    if let Some(active) = rows
        .iter()
        .find(|tab| tab.active && session.owned_tabs.contains(&tab.id))
    {
        let _ = refresh(app, session, active);
    }
    let rows = rows.into_iter().filter(|tab| session.owned_tabs.contains(&tab.id)).map(|tab| {
        let approved = web_url(app,&tab.url).is_some_and(|url| session.approved.contains(&url.origin().ascii_serialization()));
        json!({"id":tab.id,"active":tab.active,"url":if approved {page_url(&tab.url)} else {String::new()},
            "title":if approved {clipped(&tab.title,500)} else {String::new()}})
    }).collect::<Vec<_>>();
    let mut result = json!({"kind":"browser_tabs","tabs":rows});
    if let Some(id) = tab_id {
        result["tabId"] = json!(id);
    }
    Ok(result)
}

fn act(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    tab: &Tab,
    args: &Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let action = args["action"].as_str().ok_or("permission_denied")?;
    if !matches!(
        action,
        "click" | "hover" | "fill" | "select" | "scroll" | "press" | "focus" | "blur" | "scroll_to"
    ) {
        return Err("unavailable".into());
    }
    let context = session
        .observation
        .clone()
        .filter(|context| context.tab == tab.id && context.url == tab.url)
        .ok_or("permission_denied")?;
    let tab_id = tab.id.to_string();
    guard_same_page(app, cli, session, tab, cancel)?;
    let program = match action {
        "scroll" => "wheel",
        "scroll_to" => "scroll-to",
        _ => action,
    };
    let mut argv = vec![
        program,
        "--session",
        &session.upstream,
        "--tab-id",
        &tab_id,
        "--context",
        &context.context,
        "--timeout",
        "8s",
    ];
    let value;
    let delta;
    if matches!(action, "scroll" | "press") {
        let observation = context.id.as_deref().ok_or("permission_denied")?;
        argv.extend(["--observation", observation]);
        if action == "scroll" {
            delta = args["deltaY"]
                .as_i64()
                .filter(|delta| (-20_000..=20_000).contains(delta))
                .ok_or("permission_denied")?
                .to_string();
            argv.extend(["--delta-y", &delta]);
        } else {
            let key = args["key"]
                .as_str()
                .filter(|key| matches!(*key, "PageUp" | "PageDown" | "Home" | "End"))
                .ok_or("unavailable")?;
            argv.push(key);
        }
    } else {
        let target = args["ref"]
            .as_str()
            .filter(|target| reference(target))
            .ok_or("permission_denied")?;
        let role = session.refs.get(target).ok_or("permission_denied")?;
        if (action == "fill" && role != "searchbox") || (action == "select" && role != "combobox") {
            return Err("permission_denied".into());
        }
        argv.extend(["--ref", target]);
        if matches!(action, "fill" | "select") {
            value = format!(
                "--value={}",
                args["value"]
                    .as_str()
                    .filter(|value| value.len() <= 65_536 && !value.contains('\0'))
                    .ok_or("permission_denied")?
            );
            argv.push(&value);
        }
    }
    let received = cli.json(&argv, Duration::from_secs(12), Some(cancel));
    session.forget_observation();
    let answer = received?;
    // An action can cause navigation. Keep its receipt and block access to the next origin.
    if let Ok(current) = owned_tab(cli, session, cancel) {
        let _ = refresh(app, session, &current);
    }
    Ok(json!({"kind":"browser_act","ok":answer["ok"] != false}))
}

#[path = "browser_listing.rs"]
mod listing;
#[path = "browser_skill_observe.rs"]
mod observation;
use observation::{observe, reference, synchronize, wait};
