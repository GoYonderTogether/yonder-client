use crate::desktop_bot_mcp_http::{self, Tool, ToolOutcome};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{async_runtime, ipc::Channel, Manager, State, WebviewWindow, Window, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::{net::TcpListener, sync::oneshot, time::timeout};

static NEXT_REQUEST_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
pub struct McpState {
    active: Mutex<Option<Active>>,
}

struct Active {
    url: String,
    token: String,
    pending: Arc<Mutex<HashMap<u64, Pending>>>,
    server: async_runtime::JoinHandle<()>,
}

impl Drop for Active {
    fn drop(&mut self) {
        self.server.abort();
    }
}

struct Pending {
    answer: oneshot::Sender<ToolOutcome>,
    can_send: bool,
}

struct CallGuard<'a> {
    pending: &'a Mutex<HashMap<u64, Pending>>,
    id: u64,
}

impl Drop for CallGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&self.id);
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    request_id: u64,
    tool: Tool,
}

fn require_main(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main window required")
    }
}

fn service_token() -> Result<String, &'static str> {
    use std::fmt::Write;
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret).map_err(|_| "could not generate local MCP token")?;
    let mut token = String::with_capacity(secret.len() * 2);
    for byte in secret {
        write!(token, "{byte:02x}").expect("writing to a string succeeds");
    }
    Ok(token)
}

#[tauri::command]
pub async fn desktop_bot_mcp_start(
    window: WebviewWindow,
    state: State<'_, McpState>,
    channel: Channel<Call>,
) -> Result<String, &'static str> {
    require_main(&window)?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 45_973))
        .await
        .map_err(|_| "could not bind local MCP")?;
    let url = format!(
        "http://{}/mcp",
        listener
            .local_addr()
            .map_err(|_| "could not determine local MCP address")?
    );
    let token = service_token()?;
    let mut active = state.active.lock().map_err(|_| "local MCP unavailable")?;
    if active.is_some() {
        return Err("local MCP is already enabled");
    }
    let pending = Arc::new(Mutex::new(HashMap::new()));
    let calls = pending.clone();
    let server = async_runtime::spawn(desktop_bot_mcp_http::serve(
        listener,
        token.clone(),
        move |tool| {
            let (calls, channel) = (calls.clone(), channel.clone());
            async move { dispatch(&calls, &channel, tool).await }
        },
    ));
    *active = Some(Active {
        url: url.clone(),
        token,
        pending,
        server,
    });
    Ok(url)
}

async fn dispatch(
    pending: &Mutex<HashMap<u64, Pending>>,
    channel: &Channel<Call>,
    tool: Tool,
) -> ToolOutcome {
    let request_id = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let (answer, receive) = oneshot::channel();
    {
        let Ok(mut pending) = pending.lock() else {
            return ToolOutcome::failure("Yonder desktop is unavailable.");
        };
        pending.insert(
            request_id,
            Pending {
                answer,
                can_send: matches!(&tool, Tool::SendMessage(_)),
            },
        );
    }
    let _cleanup = CallGuard {
        pending,
        id: request_id,
    };
    if channel.send(Call { request_id, tool }).is_err() {
        return ToolOutcome::failure("Yonder desktop is unavailable.");
    }
    match timeout(Duration::from_secs(40), receive).await {
        Ok(Ok(outcome)) => outcome,
        _ => ToolOutcome::failure(
            "Yonder did not confirm the operation. Check the chat before sending again.",
        ),
    }
}

#[tauri::command]
pub fn desktop_bot_mcp_status(
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<Option<String>, &'static str> {
    require_main(&window)?;
    Ok(state
        .active
        .lock()
        .map_err(|_| "local MCP unavailable")?
        .as_ref()
        .map(|active| active.url.clone()))
}

#[tauri::command]
pub fn desktop_bot_mcp_copy(
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<(), &'static str> {
    require_main(&window)?;
    let config = {
        let active = state.active.lock().map_err(|_| "local MCP unavailable")?;
        let active = active.as_ref().ok_or("local MCP is disabled")?;
        json!({ "url": active.url, "headers": { "Authorization": format!("Bearer {}", active.token) } })
    };
    window
        .clipboard()
        .write_text(serde_json::to_string_pretty(&config).expect("valid config"))
        .map_err(|_| "could not copy local MCP settings")
}

#[tauri::command]
pub async fn desktop_bot_mcp_stop(
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<(), &'static str> {
    require_main(&window)?;
    if let Some(mut active) = take_active(&state) {
        active.server.abort();
        // Release the fixed listening port before the main window can enable MCP again.
        let _ = (&mut active.server).await;
    }
    Ok(())
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        drop(take_active(&window.state::<McpState>()));
    }
}

fn take_active(state: &McpState) -> Option<Active> {
    state.active.lock().ok()?.take()
}

#[tauri::command]
pub fn desktop_bot_mcp_begin_send(
    window: WebviewWindow,
    state: State<'_, McpState>,
    request_id: u64,
) -> Result<(), &'static str> {
    require_main(&window)?;
    let active = state.active.lock().map_err(|_| "local MCP unavailable")?;
    let active = active.as_ref().ok_or("local MCP is disabled")?;
    let mut pending = active.pending.lock().map_err(|_| "local MCP unavailable")?;
    let request = pending
        .get_mut(&request_id)
        .ok_or("local MCP request ended")?;
    if !std::mem::take(&mut request.can_send) {
        return Err("local MCP request cannot send a message");
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_bot_mcp_finish(
    window: WebviewWindow,
    state: State<'_, McpState>,
    request_id: u64,
    outcome: ToolOutcome,
) -> Result<(), &'static str> {
    require_main(&window)?;
    if let Some(active) = state
        .active
        .lock()
        .map_err(|_| "local MCP unavailable")?
        .as_ref()
    {
        if let Some(request) = active
            .pending
            .lock()
            .map_err(|_| "local MCP unavailable")?
            .remove(&request_id)
        {
            let _ = request.answer.send(outcome);
        }
    }
    Ok(())
}
