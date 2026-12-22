use crate::desktop_bot_mcp_http::{self, ToolOutcome};
use crate::desktop_bot_mcp_tools::Tool;
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    async_runtime, ipc::Channel, AppHandle, Manager, State, WebviewWindow, Window, WindowEvent,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::{net::TcpListener, sync::oneshot, time::timeout};

#[cfg(target_os = "macos")]
#[path = "desktop_bot_mcp_socket.rs"]
mod local_socket;

static NEXT_REQUEST_ID: AtomicU64 = AtomicU64::new(1);

/// Which account turned local MCP on for this installation. A person may sign in on several
/// computers; each one keeps its own choice, beside the other desktop preferences.
fn preference_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?
        .join("desktop-bot-mcp"))
}

fn remembered_account(app: &AppHandle) -> Option<String> {
    let value = preference_file(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn remember_account(app: &AppHandle, account: &str) -> Result<(), &'static str> {
    let path = preference_file(app).map_err(|_| "could not save local MCP preference")?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| "could not save local MCP preference")?;
    }
    fs::write(path, account).map_err(|_| "could not save local MCP preference")
}

fn forget_account(app: &AppHandle) {
    if let Ok(path) = preference_file(app) {
        let _ = fs::remove_file(path);
    }
}

#[derive(Default)]
pub struct McpState {
    active: Mutex<Option<Active>>,
    /// The account the page last reported as signed in. It is what a start is remembered for, and
    /// what tells the page whether this account left MCP on here.
    account: Mutex<Option<String>>,
}

struct Active {
    url: String,
    token: String,
    pending: Arc<Mutex<HashMap<u64, Pending>>>,
    server: async_runtime::JoinHandle<()>,
    #[cfg(target_os = "macos")]
    local: Option<(async_runtime::JoinHandle<()>, local_socket::SocketPath)>,
}

impl Drop for Active {
    fn drop(&mut self) {
        self.server.abort();
        #[cfg(target_os = "macos")]
        if let Some((server, _path)) = self.local.take() {
            server.abort();
        }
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
    if crate::env_paths::INTERNAL {
        return Err("local MCP disabled in internal builds");
    }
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
    let call = move |tool| {
        let (calls, channel) = (calls.clone(), channel.clone());
        async move { dispatch(&calls, &channel, tool).await }
    };
    #[cfg(target_os = "macos")]
    let local = local_socket::SocketPath::bind()
        .ok()
        .map(|(path, listener, uid)| {
            let server = async_runtime::spawn(local_socket::serve(listener, uid, call.clone()));
            (server, path)
        });
    let server = async_runtime::spawn(desktop_bot_mcp_http::serve(listener, token.clone(), call));
    *active = Some(Active {
        url: url.clone(),
        token,
        pending,
        server,
        #[cfg(target_os = "macos")]
        local,
    });
    // The page turned this on for the account it reported: keep that choice across restarts.
    let account = state.account.lock().ok().and_then(|slot| slot.clone());
    if let Some(account) = account {
        let _ = remember_account(window.app_handle(), &account);
    }
    Ok(url)
}

async fn dispatch(
    pending: &Mutex<HashMap<u64, Pending>>,
    channel: &Channel<Call>,
    tool: Tool,
) -> ToolOutcome {
    // The tool's own patience: a developer probe is quick, an `auto` dispatch waits out its
    // foreground window, and every other call answers well inside 40 s.
    let deadline = match &tool {
        Tool::DiagnosticsAccess(_) => Duration::from_secs(2),
        Tool::DispatchSubtask(input) if matches!(input.mode, Some(crate::desktop_bot_mcp_tools::SubtaskMode::Auto)) => {
            Duration::from_secs(65)
        }
        _ => Duration::from_secs(40),
    };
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
                can_send: tool.can_send(),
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
    match timeout(deadline, receive).await {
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

/// The page reports which account is signed in, before it decides whether to resume local MCP.
/// A different account from the one that turned it on here does not inherit that choice.
#[tauri::command]
pub fn desktop_bot_mcp_set_account(
    window: WebviewWindow,
    state: State<'_, McpState>,
    account: String,
) -> Result<(), &'static str> {
    require_main(&window)?;
    *state.account.lock().map_err(|_| "local MCP unavailable")? = Some(account);
    Ok(())
}

/// Whether the signed-in account left local MCP on for this installation.
#[tauri::command]
pub fn desktop_bot_mcp_wants_start(
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<bool, &'static str> {
    require_main(&window)?;
    let account = state
        .account
        .lock()
        .map_err(|_| "local MCP unavailable")?
        .clone();
    Ok(account.is_some() && remembered_account(window.app_handle()) == account)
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
        #[cfg(target_os = "macos")]
        if let Some((mut server, _path)) = active.local.take() {
            server.abort();
            let _ = (&mut server).await;
        }
        // Release the fixed listening port before the main window can enable MCP again.
        let _ = (&mut active.server).await;
    }
    Ok(())
}

/// Turning MCP off on purpose forgets the choice. A window that merely closes keeps it, so the
/// next launch resumes it for the same account.
#[tauri::command]
pub fn desktop_bot_mcp_forget(
    window: WebviewWindow,
    state: State<'_, McpState>,
) -> Result<(), &'static str> {
    require_main(&window)?;
    forget_account(window.app_handle());
    let _ = take_active(&state);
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
