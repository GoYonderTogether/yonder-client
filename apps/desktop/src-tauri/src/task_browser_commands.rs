use crate::browser_skill::providers::{self, Provider};
use crate::external_preview::Bounds;
use crate::local_files_store::{Context, LocalFilesState};
use crate::local_files_text::now_ms;
use crate::task_browser as browser;
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Arc};
use std::time::Duration;
use tauri::{Manager, WebviewWindow};

#[path = "task_browser_command_auth.rs"]
mod auth;
use auth::{authorize, handle, Command, Ticket};

fn arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args[key].as_str().ok_or_else(|| "invalid_request".into())
}

fn bounded<'a>(args: &'a Value, key: &str, max: usize) -> Result<&'a str, String> {
    let value = arg(args, key)?;
    handle(value, max)
        .then_some(value)
        .ok_or_else(|| "invalid_request".into())
}

async fn execute(
    window: WebviewWindow,
    ticket: Arc<Ticket>,
    command: Command,
) -> Result<Value, String> {
    ticket.active()?;
    let app = window.app_handle().clone();
    let args = command.args;
    let operation = command.operation.as_str();
    let provider = providers::requested(operation, &args)?;
    let task_id = command.origin.task_id;
    if (operation == "browser_assist" || provider.is_some())
        && !task_id
            .as_ref()
            .is_some_and(|id| id.starts_with("run_") && handle(id, 128))
    {
        return Err("permission_denied".into());
    }
    if operation == "browser_status" {
        return tauri::async_runtime::spawn_blocking(move || {
            ticket.active()?;
            Ok(providers::status(&app, &ticket.scope))
        })
        .await
        .map_err(|_| "operation_failed")?;
    }
    let starting = operation == "browser_session" && args["action"] == "start";
    if starting && provider != Some(Provider::Builtin) {
        let active = ticket.clone();
        let device = app.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            active.active()?;
            providers::start_external(&device, &active.scope, provider, &active.cancelled)
        })
        .await
        .map_err(|_| "operation_failed")??;
        if let Some(result) = result {
            return Ok(result);
        }
    }
    if !starting && args["sessionId"].as_str().is_some_and(crate::browser_skill::owns) {
        return tauri::async_runtime::spawn_blocking(move || {
            ticket.active()?;
            crate::browser_skill::execute(
                &app,
                &ticket.scope,
                &command.operation,
                &args,
                &ticket.cancelled,
                &ticket.id,
                task_id.as_deref(),
            )
        })
        .await
        .map_err(|_| "operation_failed")?;
    }
    match operation {
        "browser_assist" => {
            let session = bounded(&args, "sessionId", 128)?.to_owned();
            let reason = arg(&args, "reason")?.to_owned();
            if reason.trim().is_empty() || reason.len() > 500 {
                return Err("invalid_request".into());
            }
            let task = task_id.ok_or("permission_denied")?;
            let id = session.clone();
            let active = ticket.clone();
            let mut receiver = browser::on_main(window.clone(), move |window| {
                active.active()?;
                browser::assist::request(
                    window.app_handle(),
                    &id,
                    &active.scope,
                    active.id.clone(),
                    task,
                    reason,
                )
            })
            .await?;
            let expires = now_ms() + 300_000;
            let result = loop {
                if let Err(error) = ticket.active() {
                    break Err(error);
                }
                if now_ms() >= expires {
                    let request = ticket.id.clone();
                    let id = session.clone();
                    browser::on_main(window.clone(), move |window| {
                        browser::assist::finish(window.app_handle(), &id, &request, true);
                        Ok(())
                    })
                    .await?;
                    break receiver.await.map_err(|_| "cancelled".into());
                }
                if let Ok(reply) =
                    tokio::time::timeout(Duration::from_millis(300), &mut receiver).await
                {
                    break reply.map_err(|_| "cancelled".into());
                }
            };
            if result.is_err() {
                let request = ticket.id.clone();
                let _ = browser::on_main(window, move |window| {
                    browser::assist::finish(window.app_handle(), &session, &request, false);
                    Ok(())
                })
                .await;
            }
            result
        }
        "browser_session" => {
            browser::on_main(window, move |window| {
                ticket.active()?;
                let selected = match arg(&args, "action")? {
                    "start" => Some(browser::start(&window, ticket.scope.clone())?),
                    "stop" => {
                        let id = bounded(&args, "sessionId", 128)?;
                        browser::stop(window.app_handle(), id, &ticket.scope)?;
                        Some(id.into())
                    }
                    "list" => None,
                    _ => return Err("invalid_request".into()),
                };
                let mut sessions = browser::list(&ticket.scope);
                sessions.extend(crate::browser_skill::list(
                    window.app_handle(),
                    &ticket.scope,
                ));
                let mut result = json!({"kind":"browser_session", "sessions": sessions});
                if let Some(id) = selected {
                    result["sessionId"] = json!(id);
                }
                if args["action"] == "start" {
                    result["provider"] = json!(Provider::Builtin.id());
                }
                Ok(result)
            })
            .await
        }
        "browser_navigate" => {
            let id = bounded(&args, "sessionId", 128)?.to_owned();
            let url = arg(&args, "url")?.to_owned();
            let open_url = url.clone();
            let active = ticket.clone();
            let tab = id.clone();
            browser::on_main(window.clone(), move |window| {
                active.active()?;
                browser::navigate(window.app_handle(), &tab, Some(&active.scope), &open_url)
            })
            .await?;
            let until = (now_ms() + 15_000).min(ticket.expires);
            while now_ms() < until {
                let tab = id.clone();
                let active = ticket.clone();
                let title = browser::on_main(window.clone(), move |window| {
                    active.active()?;
                    browser::navigation_result(window.app_handle(), &tab, &active.scope)
                })
                .await?;
                if let Some(title) = title {
                    return Ok(json!({"kind":"browser_navigate", "url": url, "title": title}));
                }
                tokio::time::sleep(Duration::from_millis(70)).await;
            }
            Err("operation_failed".into())
        }
        "browser_observe" | "browser_act" => {
            let id = bounded(&args, "sessionId", 128)?.to_owned();
            let is_observe = operation == "browser_observe";
            let script = if is_observe {
                let mode = args["mode"].as_str().unwrap_or("text");
                if !matches!(mode, "text" | "snapshot") {
                    return Err("invalid_request".into());
                }
                let mut script = json!({"operation":"observe", "mode": mode});
                if args.get("ref").is_some() {
                    script["ref"] = json!(bounded(&args, "ref", 64)?);
                }
                script
            } else {
                action(&args)?
            };
            let active = ticket.clone();
            let tab = id.clone();
            let receive = browser::on_main(window.clone(), move |window| {
                active.active()?;
                browser::evaluate(window.app_handle(), &tab, &active.scope, script)
            })
            .await?;
            let value = tokio::time::timeout(Duration::from_secs(4), receive)
                .await
                .ok()
                .and_then(Result::ok)
                .ok_or("operation_failed")?;
            if is_observe {
                let active = ticket.clone();
                browser::on_main(window, move |window| {
                    active.active()?;
                    browser::observation_allowed(window.app_handle(), &id, &active.scope)
                })
                .await?;
            }
            let value: String = serde_json::from_str(&value).map_err(|_| "operation_failed")?;
            if value.len() > 300_000 {
                return Err("operation_failed".into());
            }
            let value: Value = serde_json::from_str(&value).map_err(|_| "operation_failed")?;
            if !is_observe {
                if value["ok"] != true {
                    return Err("operation_failed".into());
                }
                return Ok(json!({"kind":"browser_act", "ok":true}));
            }
            observation(value, args["mode"] == "snapshot")
        }
        _ => Err("invalid_request".into()),
    }
}

fn action(args: &Value) -> Result<Value, String> {
    let action = arg(args, "action")?;
    if action == "screenshot" {
        return Err("unavailable".into());
    }
    if action == "press" {
        let key = arg(args, "key")?;
        if !matches!(key, "PageUp" | "PageDown" | "Home" | "End") {
            return Err("unavailable".into());
        }
        return Ok(json!({"action":action, "key":key}));
    }
    if action == "scroll" {
        let delta = args["deltaY"]
            .as_i64()
            .filter(|value| (-20_000..=20_000).contains(value))
            .ok_or("invalid_request")?;
        return Ok(json!({"action":action, "deltaY":delta}));
    }
    if !matches!(
        action,
        "click" | "fill" | "select" | "hover" | "focus" | "blur" | "scroll_to"
    ) {
        return Err("invalid_request".into());
    }
    let mut script = json!({"action":action, "ref": bounded(args, "ref", 64)?});
    if matches!(action, "fill" | "select") {
        let value = arg(args, "value")?;
        if value.len() > 65_536 {
            return Err("invalid_request".into());
        }
        script["value"] = json!(value);
    }
    Ok(script)
}

fn observation(value: Value, snapshot: bool) -> Result<Value, String> {
    let text = value["text"]
        .as_str()
        .filter(|text| text.len() <= 65_536)
        .ok_or("operation_failed")?;
    let truncated = value["truncated"].as_bool().ok_or("operation_failed")?;
    let mut result = json!({"kind":"browser_observe", "text":text, "truncated":truncated});
    if snapshot {
        let elements = value["elements"]
            .as_array()
            .filter(|elements| elements.len() <= 400)
            .ok_or("operation_failed")?;
        result["elements"] = json!(elements
            .iter()
            .filter_map(|element| {
                let id = element["ref"].as_str().filter(|value| handle(value, 64))?;
                let role = element["role"].as_str().filter(|value| value.len() <= 64)?;
                let name = element["name"]
                    .as_str()
                    .filter(|value| value.len() <= 500)?;
                Some(json!({"ref":id, "role":role, "name":name}))
            })
            .collect::<Vec<Value>>());
    }
    Ok(result)
}

#[tauri::command]
pub async fn task_browser_execute(
    window: WebviewWindow,
    context: Context,
    command: Value,
) -> Value {
    let outcome = async {
        let command: Command = serde_json::from_value(command).map_err(|_| "permission_denied")?;
        let ticket = authorize(&window, context, &command)?;
        let result = execute(window, ticket.clone(), command).await?;
        ticket.active()?;
        Ok::<Value, String>(result)
    }
    .await;
    match outcome {
        Ok(result) => json!({"ok":true,"result":result}),
        Err(error) if error == "invalid_request" => json!({"ok":false,"error":"operation_failed"}),
        Err(error) => json!({"ok":false,"error":error}),
    }
}

#[tauri::command]
pub fn task_browser_cancel(window: WebviewWindow, command_id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    if let Some((_, flag)) = window
        .app_handle()
        .state::<LocalFilesState>()
        .lock()
        .map_err(|_| "read_failed")?
        .running
        .get(&command_id)
    {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub async fn task_browser_state(window: WebviewWindow) -> Result<Value, String> {
    browser::on_main(window, |window| Ok(browser::snapshot(window.app_handle()))).await
}

#[tauri::command]
pub async fn task_browser_present(
    window: WebviewWindow,
    session_id: String,
    bounds: Option<Bounds>,
) -> Result<(), String> {
    let bounds = bounds.map(|bounds| bounds.rect()).transpose()?;
    browser::on_main(window, move |window| {
        browser::present(window.app_handle(), &session_id, bounds)
    })
    .await
}

#[tauri::command]
pub async fn task_browser_set_control(
    window: WebviewWindow,
    session_id: String,
    user_controlled: bool,
) -> Result<(), String> {
    browser::on_main(window, move |window| {
        browser::control(window.app_handle(), &session_id, user_controlled)
    })
    .await
}

#[tauri::command]
pub async fn task_browser_approve_origin(
    window: WebviewWindow,
    session_id: String,
    origin: String,
    approved: bool,
) -> Result<(), String> {
    browser::on_main(window, move |window| {
        if crate::browser_skill::owns(&session_id) {
            crate::browser_skill::approve(window.app_handle(), &session_id, &origin, approved)
        } else {
            browser::approve(window.app_handle(), &session_id, &origin, approved)
        }
    })
    .await
}

#[tauri::command]
pub async fn task_browser_navigate(
    window: WebviewWindow,
    session_id: String,
    url: String,
) -> Result<(), String> {
    browser::on_main(window, move |window| {
        browser::navigate(window.app_handle(), &session_id, None, &url)
    })
    .await
}

#[tauri::command]
pub async fn task_browser_history(
    window: WebviewWindow,
    session_id: String,
    direction: i32,
) -> Result<(), String> {
    browser::on_main(window, move |window| {
        browser::history(window.app_handle(), &session_id, direction)
    })
    .await
}

#[tauri::command]
pub async fn task_browser_open_in_browser(
    window: WebviewWindow,
    session_id: String,
) -> Result<(), String> {
    if crate::browser_skill::owns(&session_id) {
        if window.label() != "main" {
            return Err("permission_denied".into());
        }
        let app = window.app_handle().clone();
        return tauri::async_runtime::spawn_blocking(move || {
            crate::browser_skill::open_in_browser(&app, &session_id)
        })
        .await
        .map_err(|_| "operation_failed")?;
    }
    browser::on_main(window, move |window| {
        browser::open_in_browser(window.app_handle(), &session_id)
    })
    .await
}

#[tauri::command]
pub async fn task_browser_stop(window: WebviewWindow, session_id: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    if crate::browser_skill::owns(&session_id) {
        let app = window.app_handle().clone();
        return tauri::async_runtime::spawn_blocking(move || {
            crate::browser_skill::user_stop(&app, &session_id)
        })
        .await
        .map_err(|_| "operation_failed")?;
    }
    browser::on_main(window, move |window| {
        browser::user_stop(window.app_handle(), &session_id)
    })
    .await
}
