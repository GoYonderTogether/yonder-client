use super::{
    notify,
    session::{apply_control, tab},
    Scope,
};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::oneshot;

pub(super) struct Request {
    id: String,
    task: String,
    reason: String,
    user: bool,
    response: oneshot::Sender<Value>,
}

impl Request {
    pub fn ui(&self) -> Value {
        json!({"requestId":self.id,"taskId":self.task,"reason":self.reason,"status":if self.user {"user"} else {"requested"}})
    }
}

pub fn request(
    app: &AppHandle,
    session: &str,
    scope: &Scope,
    id: String,
    task: String,
    reason: String,
) -> Result<oneshot::Receiver<Value>, String> {
    let receiver = tab(app, session, Some(scope), |tab| {
        let mut page = tab.page.borrow_mut();
        if page.user
            || page.executing
            || page.takeover.is_some()
            || page.assist.is_some()
            || page.status != "ready"
        {
            return Err("permission_denied".into());
        }
        let (response, receiver) = oneshot::channel();
        page.assist = Some(Request {
            id,
            task,
            reason,
            user: false,
            response,
        });
        Ok(receiver)
    })?;
    notify(app);
    Ok(receiver)
}

fn respond(
    app: &AppHandle,
    session: &str,
    id: &str,
    action: &str,
    note: Option<String>,
) -> Result<(), String> {
    tab(app, session, None, |tab| {
        let mut page = tab.page.borrow_mut();
        let request = page
            .assist
            .as_mut()
            .filter(|request| request.id == id)
            .ok_or("permission_denied")?;
        match (action, request.user) {
            ("approve", false) => {
                request.user = true;
                drop(page);
                apply_control(app, tab, true);
            }
            ("decline", false) | ("return", true) => {
                let request = page.assist.take().ok_or("permission_denied")?;
                drop(page);
                let status = if action == "return" {
                    apply_control(app, tab, false);
                    "returned"
                } else {
                    "declined"
                };
                let mut result =
                    json!({"kind":"browser_assist","sessionId":session,"status":status});
                if let Some(note) = note.filter(|note| {
                    action == "return" && !note.trim().is_empty() && note.len() <= 500
                }) {
                    result["note"] = json!(note);
                }
                let _ = request.response.send(result);
            }
            _ => return Err("permission_denied".into()),
        }
        Ok(())
    })?;
    notify(app);
    Ok(())
}

pub fn finish(app: &AppHandle, session: &str, id: &str, timed_out: bool) {
    let _ = tab(app, session, None, |tab| {
        let mut page = tab.page.borrow_mut();
        if page.assist.as_ref().is_some_and(|request| request.id == id) {
            if let Some(request) = page.assist.take().filter(|_| timed_out) {
                let _ = request.response.send(
                    json!({"kind":"browser_assist","sessionId":session,"status":"timed_out"}),
                );
            }
        }
        Ok(())
    });
    notify(app);
}

#[tauri::command]
pub async fn task_browser_handoff(
    window: WebviewWindow,
    session_id: String,
    request_id: String,
    action: String,
    note: Option<String>,
) -> Result<(), String> {
    super::on_main(window, move |window| {
        respond(window.app_handle(), &session_id, &request_id, &action, note)
    })
    .await
}
