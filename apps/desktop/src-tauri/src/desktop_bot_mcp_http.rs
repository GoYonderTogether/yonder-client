//! The local Bot MCP's HTTP transport: one JSON-RPC endpoint, two ways in (a loopback port with a
//! bearer token, and on macOS the same user's Unix socket), and the guide served here rather than
//! through the WebView (SPEC §5.1, §5.3).

use crate::desktop_bot_mcp_check::invalid;
use crate::desktop_bot_mcp_tools::{self as tools, Tool};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header::{AUTHORIZATION, CONTENT_TYPE, HOST, ORIGIN},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{future::Future, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpListener,
    task::JoinSet,
    time::timeout,
};

pub(super) const MAX_CONNECTIONS: usize = 32;
/// Enough for an 8,000-character instruction plus the JSON around it, and no more.
const MAX_REQUEST_BYTES: usize = 256 * 1024;
type Reply = Response<Full<Bytes>>;

#[derive(Deserialize)]
#[serde(untagged)]
pub enum ToolOutcome {
    Success { result: Value },
    Failure { error: String },
}

impl ToolOutcome {
    pub fn failure(message: &str) -> Self {
        Self::Failure {
            error: message.into(),
        }
    }

    fn into_result(self) -> Value {
        match self {
            Self::Success { result } => json!({
                "content": [{ "type": "text", "text": result.to_string() }],
                "structuredContent": result,
            }),
            Self::Failure { error } => json!({
                "content": [{ "type": "text", "text": error }],
                "isError": true,
            }),
        }
    }
}

pub async fn serve<F, Fut>(listener: TcpListener, token: String, call: F)
where
    F: Fn(Tool) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ToolOutcome> + Send + 'static,
{
    let Ok(address) = listener.local_addr() else {
        return;
    };
    let access = Arc::new(Access::Tcp {
        host: address.to_string(),
        bearer: format!("Bearer {token}"),
    });
    let call = Arc::new(call);
    let mut connections = JoinSet::new();
    loop {
        while connections.try_join_next().is_some() {}
        if connections.len() == MAX_CONNECTIONS {
            let _ = connections.join_next().await;
        }
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        connections.spawn(serve_connection(stream, access.clone(), call.clone()));
    }
}

#[cfg(target_os = "macos")]
pub async fn serve_same_user<F, Fut>(stream: tokio::net::UnixStream, uid: u32, call: Arc<F>)
where
    F: Fn(Tool) -> Fut,
    Fut: Future<Output = ToolOutcome>,
{
    if stream.peer_cred().is_ok_and(|credential| credential.uid() == uid) {
        serve_connection(stream, Arc::new(Access::SameUser), call).await;
    }
}

enum Access {
    Tcp { host: String, bearer: String },
    #[cfg(target_os = "macos")]
    SameUser,
}

async fn serve_connection<S, F, Fut>(stream: S, access: Arc<Access>, call: Arc<F>)
where
    S: AsyncRead + AsyncWrite + Unpin,
    F: Fn(Tool) -> Fut,
    Fut: Future<Output = ToolOutcome>,
{
    let service = service_fn(move |request| {
        let (access, call) = (access.clone(), call.clone());
        async move { Ok::<_, std::convert::Infallible>(route(request, &access, &*call).await) }
    });
    let _ = http1::Builder::new()
        .keep_alive(false)
        .timer(TokioTimer::new())
        .header_read_timeout(Duration::from_secs(5))
        .serve_connection(TokioIo::new(stream), service)
        .await;
}

async fn route<F, Fut>(request: Request<Incoming>, access: &Access, call: &F) -> Reply
where
    F: Fn(Tool) -> Fut,
    Fut: Future<Output = ToolOutcome>,
{
    // Native MCP clients don't send Origin. Reject browser origins and alternate Host headers
    // before parsing a body, including requests from a DNS-rebound hostname.
    let headers = request.headers();
    let host = match access {
        Access::Tcp { host, .. } => host.as_str(),
        #[cfg(target_os = "macos")]
        Access::SameUser => "localhost",
    };
    if headers.contains_key(ORIGIN)
        || headers
            .get(HOST)
            .is_none_or(|value| value.as_bytes() != host.as_bytes())
        || headers.get_all(HOST).iter().count() != 1
    {
        return empty(StatusCode::FORBIDDEN);
    }
    match access {
        Access::Tcp { bearer, .. }
            if headers
                .get(AUTHORIZATION)
                .is_none_or(|value| !bool::from(value.as_bytes().ct_eq(bearer.as_bytes())))
                || headers.get_all(AUTHORIZATION).iter().count() != 1 =>
        {
            return Response::builder()
                .status(StatusCode::UNAUTHORIZED)
                .header("www-authenticate", "Bearer")
                .body(Full::default())
                .expect("static response headers");
        }
        _ => {}
    }
    if request
        .uri()
        .path_and_query()
        .is_none_or(|path| path.as_str() != "/mcp")
    {
        return empty(StatusCode::NOT_FOUND);
    }
    if request.method() != Method::POST {
        return Response::builder()
            .status(StatusCode::METHOD_NOT_ALLOWED)
            .header("allow", "POST")
            .body(Full::default())
            .expect("static response headers");
    }
    if headers.get("mcp-protocol-version").is_some_and(|version| {
        !matches!(
            version.as_bytes(),
            b"2025-03-26" | b"2025-06-18" | b"2025-11-25"
        )
    }) {
        return rpc_error(
            StatusCode::BAD_REQUEST,
            Value::Null,
            -32600,
            "Unsupported MCP protocol version",
        );
    }
    if headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_none_or(|value| !value.trim().eq_ignore_ascii_case("application/json"))
    {
        return empty(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let body = timeout(
        Duration::from_secs(5),
        Limited::new(request.into_body(), MAX_REQUEST_BYTES).collect(),
    )
    .await;
    let body = match body {
        Ok(Ok(body)) => body.to_bytes(),
        Ok(Err(_)) => return empty(StatusCode::PAYLOAD_TOO_LARGE),
        Err(_) => return empty(StatusCode::REQUEST_TIMEOUT),
    };
    let message: Value = match serde_json::from_slice(&body) {
        Ok(message) => message,
        Err(_) => return rpc_error(StatusCode::BAD_REQUEST, Value::Null, -32700, "Invalid JSON"),
    };
    rpc(message, call).await
}

async fn rpc<F, Fut>(message: Value, call: &F) -> Reply
where
    F: Fn(Tool) -> Fut,
    Fut: Future<Output = ToolOutcome>,
{
    let id = message.get("id").cloned();
    let method = message.get("method").and_then(Value::as_str);
    if message.get("jsonrpc").and_then(Value::as_str) != Some("2.0")
        || method.is_none()
        || id
            .as_ref()
            .is_some_and(|id| !(id.is_string() || id.is_i64() || id.is_u64()))
    {
        return rpc_error(
            StatusCode::BAD_REQUEST,
            Value::Null,
            -32600,
            "Invalid JSON-RPC request",
        );
    }
    let Some(id) = id else {
        return empty(StatusCode::ACCEPTED);
    };
    let result = match method {
        Some("initialize") => {
            let requested = message
                .pointer("/params/protocolVersion")
                .and_then(Value::as_str);
            let protocol = match requested {
                Some(version @ ("2025-03-26" | "2025-11-25")) => version,
                _ => tools::PROTOCOL_VERSION,
            };
            // The guide is repeated three ways so every client finds one: the standard
            // `instructions`, the `yonder://guide` resource, and the `get_guide` tool.
            json!({
                "protocolVersion": protocol,
                "capabilities": { "tools": {}, "resources": {} },
                "serverInfo": { "name": "yonder-bot", "version": env!("CARGO_PKG_VERSION") },
                "instructions": guide(),
            })
        }
        Some("ping") => json!({}),
        Some("resources/list") => json!({
            "resources": [{
                "uri": GUIDE_URI,
                "name": "Yonder Local MCP Usage Guide",
                "description": "How to dispatch a task, choose a model, and what is off limits.",
                "mimeType": "text/markdown",
            }],
        }),
        Some("resources/read") => {
            if message.pointer("/params/uri").and_then(Value::as_str) != Some(GUIDE_URI) {
                return rpc_error(StatusCode::OK, id, -32602, "Unknown resource");
            }
            json!({
                "contents": [{
                    "uri": GUIDE_URI,
                    "mimeType": "text/markdown",
                    "text": guide(),
                }],
            })
        }
        Some("tools/list") => {
            let enabled = matches!(
                call(Tool::DiagnosticsAccess(tools::Empty {})).await,
                ToolOutcome::Success { result } if result["enabled"] == true
            );
            json!({ "tools": tools::tools(enabled) })
        }
        Some("tools/call") => {
            let mut params = message.get("params").cloned().unwrap_or_default();
            if let Some(params) = params.as_object_mut() {
                params.entry("arguments").or_insert_with(|| json!({}));
                // MCP clients can attach request metadata independently of the tool arguments.
                params.remove("_meta");
            }
            let Ok(tool) = serde_json::from_value::<Tool>(params) else {
                return rpc_error(
                    StatusCode::OK,
                    id,
                    -32602,
                    "Unknown tool or invalid arguments",
                );
            };
            if let Some(message) = invalid(&tool) {
                return rpc_error(StatusCode::OK, id, -32602, message);
            }
            if tool.served_locally() {
                return json_reply(
                    StatusCode::OK,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": ToolOutcome::Success {
                            result: json!({ "version": "2", "guide": guide() }),
                        }
                        .into_result(),
                    }),
                );
            }
            call(tool).await.into_result()
        }
        _ => return rpc_error(StatusCode::OK, id, -32601, "Method not found"),
    };
    json_reply(
        StatusCode::OK,
        json!({ "jsonrpc": "2.0", "id": id, "result": result }),
    )
}

fn empty(status: StatusCode) -> Reply {
    Response::builder()
        .status(status)
        .body(Full::default())
        .expect("valid status")
}

fn rpc_error(status: StatusCode, id: Value, code: i32, message: &str) -> Reply {
    json_reply(
        status,
        json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    )
}

fn json_reply(status: StatusCode, body: Value) -> Reply {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .header("cache-control", "no-store")
        .body(Full::new(Bytes::from(body.to_string())))
        .expect("static response headers")
}

#[cfg(test)]
#[path = "desktop_bot_mcp_http_test.rs"]
mod tests;

pub(super) const GUIDE_URI: &str = "yonder://guide";

/// The one guide every client gets, whether it reads `initialize.instructions`, `yonder://guide`
/// or the `get_guide` tool (SPEC §5.1). Written for a model that has to act on it at once.
pub(super) fn guide() -> &'static str {
    GUIDE
}

const GUIDE: &str = r#"# Yonder Local MCP

This is the local hub of the Yonder desktop app the user is signed in to. Use it to talk with their
Yonder Bot, read its past chats, dispatch and manage tasks that every Yonder client can see, read
and write model notes, and see which devices and connectors the account can use.

## Dispatching a task (the main use)

1. Call `list_models` first. Read `provider.note` and `model.note` — they are the user's own record
   of what each provider and model is good at, how stable it is and what it costs — plus each
   model's `efforts` and `deviceStatus`.
2. Choose the `choiceId` (mdl_…) and, when the model declares them, the `effort` that fit this
   job: code changes, UI work, long-context analysis, a quick look. Leave both out to let Yonder
   route by the Bot, the task scene and the fallback order.
3. Call `dispatch_subtask` with a `title` and an `instruction` that can be checked: goal, scope,
   constraints, acceptance. Add `sourceClient` with your own name so the user can tell clients
   apart. `mode: "background"` (the default) returns the task id at once.
4. Follow it with `get_task` or `list_tasks`: state, steps, progress, current tool, result. Use
   `manage_task` to pause, resume, cancel, change the requirement, or search the saved record.
5. When you learn something lasting — a provider was slow or rate-limited at some hour, a model is
   best for a kind of project — call `update_model_notes` (replace, append or clear; at most 500
   characters each). It takes effect at once and the user sees it in their settings.

Tasks dispatched here run with the account's execution tools (authorised device connectors, web
reads, skills) and **no private memory at all**: do not expect or ask for the user's memory, and do
not try to get it through a task.

## Talking with the Bot

`list_bots` names the Bots this account can chat with; `send_message` and `get_reply` are the
ordinary private chat, with the account's normal rules and billing. `list_conversations` and
`get_conversation_messages` read the user's own Bot chats and task sessions, and never mark their
messages read.

## Never

- This MCP deliberately has no memory tool, route or resource. Do not look for one.
- Never ask for, print or store a plaintext API key. No tool here accepts one, and a key-like note
  is refused.
- Only the signed-in user's own Bot chats and task sessions are reachable. Person-to-person chats,
  groups, system sessions and visitor chats are not.
- Do not sign in, sign out, change a password or phone number, delete an account or a Bot.
"#;
