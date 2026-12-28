use crate::local_files_store::{Capabilities, Context, LocalFilesState};
use crate::local_files_text::now_ms;
use crate::task_browser::Scope;
use serde::Deserialize;
use serde_json::Value;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Origin {
    pub(super) bot_id: String,
    pub(super) conversation_id: String,
    pub(super) task_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Command {
    pub(super) id: String,
    pub(super) connector_id: String,
    pub(super) connection_id: String,
    pub(super) device_id: String,
    pub(super) revision: u64,
    pub(super) expires_at_ms: u64,
    pub(super) path: String,
    pub(super) scope: String,
    pub(super) origin: Origin,
    pub(super) capabilities: Capabilities,
    pub(super) operation: String,
    #[serde(default)]
    pub(super) args: Value,
}

pub(super) struct Ticket {
    pub(super) app: AppHandle,
    pub(super) id: String,
    pub(super) scope: Scope,
    pub(super) expires: u64,
    pub(super) cancelled: Arc<AtomicBool>,
}

impl Ticket {
    pub(super) fn active(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::SeqCst) || now_ms() >= self.expires {
            return Err("cancelled".into());
        }
        self.scope.require(&self.app)
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        if let Ok(mut store) = self.app.state::<LocalFilesState>().lock() {
            store.running.remove(&self.id);
        }
    }
}

pub(super) fn handle(value: &str, max: usize) -> bool {
    !value.is_empty()
        && value.len() <= max
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

pub(super) fn authorize(
    window: &WebviewWindow,
    context: Context,
    command: &Command,
) -> Result<Arc<Ticket>, String> {
    if window.label() != "main"
        || command.scope != "device"
        || command.connector_id != "computer-control"
        || command.device_id != context.device_id
        || !command.capabilities.browser
        || !command.path.is_empty()
        || now_ms() >= command.expires_at_ms
        || !handle(&command.origin.bot_id, 128)
        || !handle(&command.origin.conversation_id, 128)
        || !handle(&command.id, 128)
    {
        return Err("permission_denied".into());
    }
    let app = window.app_handle();
    let state = app.state::<LocalFilesState>();
    let mut store = state.lock().map_err(|_| "read_failed")?;
    let grant = store.grant_for(&context, &command.connection_id)?;
    if grant.scope != "device"
        || grant.connector_id != "computer-control"
        || grant.revision != command.revision
        || grant.capabilities != command.capabilities
        || store.running.contains_key(&command.id)
    {
        return Err("permission_denied".into());
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    store.running.insert(
        command.id.clone(),
        (command.connection_id.clone(), cancelled.clone()),
    );
    Ok(Arc::new(Ticket {
        app: app.clone(),
        id: command.id.clone(),
        cancelled,
        expires: command.expires_at_ms,
        scope: Scope {
            context,
            connection: command.connection_id.clone(),
            revision: command.revision,
            conversation: command.origin.conversation_id.clone(),
            bot: command.origin.bot_id.clone(),
            task: command.origin.task_id.clone(),
        },
    }))
}
