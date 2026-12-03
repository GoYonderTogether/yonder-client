use super::{notify, valid_url, web_url, ActionStatus, Page, Scope, Tab, Takeover, TABS};
use crate::local_files_text::now_ms;
use crate::task_browser_platform as platform;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::oneshot;
use wry::Rect;

const DOM: &str = include_str!("task_browser_dom.js");
const EFFECT: &str = include_str!("task_browser_effect.js");
const CLEAR_EFFECT: &str = "document.querySelector('[data-yonder-task-browser-effect]')?.remove()";
const TAKEOVER_TIMEOUT: Duration = Duration::from_secs(4);

pub(super) fn tab<T>(
    app: &AppHandle,
    id: &str,
    scope: Option<&Scope>,
    run: impl FnOnce(&Tab) -> Result<T, String>,
) -> Result<T, String> {
    TABS.with(|tabs| {
        let tabs = tabs.try_borrow().map_err(|_| "operation_failed")?;
        let tab = tabs
            .get(id)
            .filter(|tab| scope.is_none_or(|scope| &tab.scope == scope))
            .ok_or("browser_session_not_found")?;
        tab.scope.require(app)?;
        run(tab)
    })
}

pub fn list(scope: &Scope) -> Vec<Value> {
    TABS.with(|tabs| {
        tabs.borrow()
            .iter()
            .filter(|(_, tab)| &tab.scope == scope)
            .map(|(id, tab)| {
                let page = tab.page.borrow();
                if page.user || page.takeover.is_some() || page.assist.is_some() {
                    json!({"id": id, "url":"", "title":"", "provider":"builtin"})
                } else {
                    json!({"id": id, "url": page.url, "title": page.title, "provider":"builtin"})
                }
            })
            .collect()
    })
}

pub fn stop(app: &AppHandle, id: &str, scope: &Scope) -> Result<(), String> {
    tab(app, id, Some(scope), |tab| {
        let page = tab.page.borrow();
        if page.user || page.executing || page.takeover.is_some() || page.assist.is_some() {
            Err("permission_denied".into())
        } else {
            Ok(())
        }
    })?;
    TABS.with(|tabs| tabs.borrow_mut().remove(id));
    notify(app);
    Ok(())
}

pub fn user_stop(app: &AppHandle, id: &str) -> Result<(), String> {
    tab(app, id, None, |tab| {
        if tab.page.borrow().executing {
            Err("operation_failed".into())
        } else {
            Ok(())
        }
    })?;
    TABS.with(|tabs| tabs.borrow_mut().remove(id));
    notify(app);
    Ok(())
}

pub fn present(app: &AppHandle, id: &str, bounds: Option<Rect>) -> Result<(), String> {
    tab(app, id, None, |tab| {
        if let Some(bounds) = bounds {
            tab.view
                .set_bounds(bounds)
                .map_err(|_| "operation_failed")?;
        }
        present_tab(tab, bounds.is_some())
    })?;
    if bounds.is_some() {
        TABS.with(|tabs| {
            for (other, tab) in tabs.borrow().iter() {
                if other != id {
                    let _ = present_tab(tab, false);
                }
            }
        });
    }
    Ok(())
}

fn present_tab(tab: &Tab, shown: bool) -> Result<(), String> {
    tab.view
        .set_visible(shown)
        .map_err(|_| "operation_failed")?;
    let mut page = tab.page.borrow_mut();
    if page.presented && !shown {
        let _ = tab.view.evaluate_script(CLEAR_EFFECT);
    }
    page.presented = shown;
    Ok(())
}

pub fn control(app: &AppHandle, id: &str, user: bool) -> Result<(), String> {
    let wait = tab(app, id, None, |tab| {
        let mut page = tab.page.borrow_mut();
        if page.assist.is_some() {
            return Err("permission_denied".into());
        }
        if user && page.executing {
            if matches!(page.takeover, Some(Takeover::Pending(_))) {
                return Ok(None);
            }
            let deadline = Instant::now() + TAKEOVER_TIMEOUT;
            page.takeover = Some(Takeover::Pending(deadline));
            drop(page);
            let _ = tab.view.evaluate_script(CLEAR_EFFECT);
            return Ok(Some(deadline));
        }
        if page.executing && !user {
            return Err("operation_failed".into());
        }
        drop(page);
        apply_control(app, tab, user);
        Ok(None)
    })?;
    if let Some(deadline) = wait {
        let id = id.to_owned();
        let native = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep_until(deadline.into()).await;
            let app = native.clone();
            let _ = native.run_on_main_thread(move || {
                let changed = tab(&app, &id, None, |tab| {
                    let mut page = tab.page.borrow_mut();
                    if page.takeover == Some(Takeover::Pending(deadline)) {
                        page.takeover = Some(Takeover::Failed);
                        return Ok(true);
                    }
                    Ok(false)
                });
                if changed == Ok(true) {
                    notify(&app);
                }
            });
        });
    }
    notify(app);
    Ok(())
}

pub(super) fn apply_control(app: &AppHandle, tab: &Tab, user: bool) {
    let mut page = tab.page.borrow_mut();
    page.user = user;
    page.takeover = None;
    page.last_action = None;
    if !user {
        if let Some(url) = web_url(app, &page.url) {
            let origin = url.origin().ascii_serialization();
            if !page.approved.contains(&origin) {
                page.pending = Some(origin);
            }
        }
    }
    drop(page);
    platform::interactive(&tab.view, user);
    let _ = tab.view.evaluate_script(&format!(
        "delete window.__yonderTaskBrowserRefs; {CLEAR_EFFECT}"
    ));
}

pub fn approve(app: &AppHandle, id: &str, origin: &str, approved: bool) -> Result<(), String> {
    tab(app, id, None, |tab| {
        let mut page = tab.page.borrow_mut();
        if page.pending.as_deref() != Some(origin) {
            return Err("permission_denied".into());
        }
        if approved {
            page.approved.insert(origin.into());
        }
        page.pending = None;
        Ok(())
    })?;
    notify(app);
    Ok(())
}

pub fn navigate(
    app: &AppHandle,
    id: &str,
    scope: Option<&Scope>,
    value: &str,
) -> Result<(), String> {
    let result = tab(app, id, scope, |tab| {
        {
            let mut page = tab.page.borrow_mut();
            if (scope.is_none() != page.user)
                || page.executing
                || page.takeover.is_some()
                || (scope.is_some() && page.assist.is_some())
                || (scope.is_some() && page.status == "loading")
            {
                return Err("permission_denied".into());
            }
            if !valid_url(app, &mut page, value) {
                return Err("permission_denied".into());
            }
            page.pending = None;
            page.status = "loading";
        }
        if tab.view.load_url(value).is_err() {
            tab.page.borrow_mut().status = "failed";
            return Err("operation_failed".into());
        }
        Ok(())
    });
    notify(app);
    result
}

pub fn history(app: &AppHandle, id: &str, direction: i32) -> Result<(), String> {
    if ![-1, 1].contains(&direction) {
        return Err("invalid_request".into());
    }
    tab(app, id, None, |tab| {
        if !tab.page.borrow().user {
            return Err("permission_denied".into());
        }
        platform::history(&tab.view, direction);
        Ok(())
    })
}

pub fn navigation_result(
    app: &AppHandle,
    id: &str,
    scope: &Scope,
) -> Result<Option<String>, String> {
    tab(app, id, Some(scope), |tab| {
        let page = tab.page.borrow();
        if page.user || page.pending.is_some() || page.takeover.is_some() || page.assist.is_some() {
            return Err("permission_denied".into());
        }
        match page.status {
            "loading" => Ok(None),
            "ready" => Ok(Some(page.title.clone())),
            _ => Err("operation_failed".into()),
        }
    })
}

pub fn evaluate(
    app: &AppHandle,
    id: &str,
    scope: &Scope,
    mut command: Value,
) -> Result<oneshot::Receiver<String>, String> {
    tab(app, id, Some(scope), |tab| {
        let generation = {
            let mut page = tab.page.borrow_mut();
            let origin = web_url(app, &page.url).map(|url| url.origin().ascii_serialization());
            if page.user
                || page.executing
                || page.takeover.is_some()
                || page.assist.is_some()
                || page.pending.is_some()
                || page.status != "ready"
                || !origin
                    .as_ref()
                    .is_some_and(|origin| page.approved.contains(origin))
            {
                return Err("permission_denied".into());
            }
            page.generation += 1;
            command["generation"] = json!(page.generation);
            command["origin"] = json!(origin);
            command["visual"] = json!(page.presented);
            page.executing = true;
            page.generation
        };
        let (send, receive) = oneshot::channel();
        let script = format!(
            "({})({command}, {})",
            DOM.trim_end().trim_end_matches(';'),
            EFFECT.trim_end().trim_end_matches(';'),
        );
        let action = command["action"].as_str().map(str::to_owned);
        let id = id.to_owned();
        let app = app.clone();
        let send = std::sync::Mutex::new(Some(send));
        if tab
            .view
            .evaluate_script_with_callback(&script, move |value| {
                let Some(send) = send.lock().ok().and_then(|mut slot| slot.take()) else {
                    return;
                };
                let id = id.clone();
                let action = action.clone();
                let native = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let changed = self::tab(&native, &id, None, |tab| {
                        let mut page = tab.page.borrow_mut();
                        if page.generation != generation {
                            return Ok(false);
                        }
                        page.executing = false;
                        if let Some(allowed) = finish_takeover(&mut page, Instant::now()) {
                            if allowed {
                                drop(page);
                                apply_control(&native, tab, true);
                            }
                            return Ok(true);
                        }
                        if let Some(action) =
                            action.filter(|_| page.takeover.is_none() && action_performed(&value))
                        {
                            page.last_action = Some(ActionStatus {
                                action,
                                sequence: generation,
                                occurred_at_ms: now_ms(),
                            });
                            return Ok(true);
                        }
                        Ok(false)
                    });
                    if changed == Ok(true) {
                        notify(&native);
                    }
                    let _ = send.send(value);
                });
            })
            .is_err()
        {
            tab.page.borrow_mut().executing = false;
            return Err("operation_failed".into());
        }
        Ok(receive)
    })
}

fn finish_takeover(page: &mut Page, now: Instant) -> Option<bool> {
    let Some(Takeover::Pending(deadline)) = page.takeover else {
        return None;
    };
    if now >= deadline {
        page.takeover = Some(Takeover::Failed);
        return Some(false);
    }
    Some(true)
}

fn action_performed(value: &str) -> bool {
    value.len() <= 512
        && serde_json::from_str::<String>(value)
            .ok()
            .and_then(|body| serde_json::from_str::<Value>(&body).ok())
            .is_some_and(|body| body["ok"] == true && body["performed"] == true)
}

pub fn observation_allowed(app: &AppHandle, id: &str, scope: &Scope) -> Result<(), String> {
    tab(app, id, Some(scope), |tab| {
        let page = tab.page.borrow();
        if page.user
            || page.pending.is_some()
            || page.takeover.is_some()
            || page.assist.is_some()
            || page.status != "ready"
        {
            return Err("permission_denied".into());
        }
        Ok(())
    })
}

pub fn open_in_browser(app: &AppHandle, id: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    tab(app, id, None, |tab| {
        let raw = tab.view.url().map_err(|_| "operation_failed")?;
        let url = web_url(app, &raw).ok_or("permission_denied")?;
        app.opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|_| "operation_failed".into())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_reply_cannot_grant_takeover_before_the_watchdog_runs() {
        let deadline = Instant::now() + TAKEOVER_TIMEOUT;
        let mut page = Page {
            takeover: Some(Takeover::Pending(deadline)),
            ..Page::default()
        };
        assert_eq!(
            finish_takeover(&mut page, deadline - Duration::from_millis(1)),
            Some(true)
        );
        assert_eq!(finish_takeover(&mut page, deadline), Some(false));
        assert!(page.takeover == Some(Takeover::Failed));
        assert_eq!(
            finish_takeover(&mut page, deadline + Duration::from_secs(1)),
            None
        );
        assert!(page.takeover == Some(Takeover::Failed));
        assert!(!page.user);
    }
}
