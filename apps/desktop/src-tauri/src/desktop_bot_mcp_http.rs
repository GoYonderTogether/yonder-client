use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header::{AUTHORIZATION, CONTENT_TYPE, HOST, ORIGIN},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{future::Future, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpListener,
    task::JoinSet,
    time::timeout,
};

const PROTOCOL_VERSION: &str = "2025-06-18";
pub(super) const MAX_CONNECTIONS: usize = 32;
const MAX_REQUEST_BYTES: usize = 128 * 1024;
type Reply = Response<Full<Bytes>>;

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "name",
    content = "arguments",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Tool {
    ListBots(Empty),
    SendMessage(SendMessage),
    GetReply(GetReply),
    DeviceDiagnostics(DeviceDiagnostics),
    DeviceConnectorCalendarProbe(DeviceConnectorCalendarProbe),
    #[serde(skip_deserializing)]
    DiagnosticsAccess(Empty),
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Empty {}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendMessage {
    pub bot_id: String,
    pub message: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GetReply {
    pub message_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceDiagnostics {
    action: DiagnosticsAction,
    #[serde(skip_serializing_if = "Option::is_none")]
    device_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    policy: Option<DiagnosticsUpdatePolicy>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceConnectorCalendarProbe {
    device_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    connection_id: Option<String>,
    from: String,
    to: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum DiagnosticsAction {
    List,
    Status,
    Logs,
    Update,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum DiagnosticsUpdatePolicy {
    AfterIdle,
    InstallNow,
}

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
                _ => PROTOCOL_VERSION,
            };
            json!({
                "protocolVersion": protocol,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "yonder-bot", "version": env!("CARGO_PKG_VERSION") },
            })
        }
        Some("ping") => json!({}),
        Some("tools/list") => {
            let enabled = matches!(
                call(Tool::DiagnosticsAccess(Empty {})).await,
                ToolOutcome::Success { result } if result["enabled"] == true
            );
            json!({ "tools": tools(enabled) })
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
            match &tool {
                Tool::SendMessage(input)
                    if !valid_id(&input.bot_id)
                        || !(1..=32_000).contains(&input.message.len())
                        || input.message.trim().is_empty()
                        || input.message.contains('\0') =>
                {
                    return rpc_error(StatusCode::OK, id, -32602, "Invalid Bot ID or message");
                }
                Tool::GetReply(input) if !valid_id(&input.message_id) => {
                    return rpc_error(StatusCode::OK, id, -32602, "Invalid message ID");
                }
                Tool::DeviceDiagnostics(input)
                    if match input.action {
                        DiagnosticsAction::List => input.device_id.is_some(),
                        _ => input.device_id.as_deref().is_none_or(|id| !valid_device_ref(id, "dev_")),
                    } =>
                {
                    return rpc_error(StatusCode::OK, id, -32602, "Invalid device ID");
                }
                Tool::DeviceDiagnostics(input)
                    if input.policy.is_some()
                        && !matches!(input.action, DiagnosticsAction::Update) =>
                {
                    return rpc_error(
                        StatusCode::OK,
                        id,
                        -32602,
                        "Policy is only accepted for update",
                    );
                }
                Tool::DeviceConnectorCalendarProbe(input)
                    if !valid_device_ref(&input.device_id, "dev_")
                        || input.connection_id.as_deref().is_some_and(|id| !valid_device_ref(id, "con_"))
                        || input.from.len() != 10
                        || input.to.len() != 10 =>
                {
                    return rpc_error(StatusCode::OK, id, -32602, "Invalid device, connection or date range");
                }
                _ => {}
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

fn valid_id(value: &str) -> bool {
    (1..=180).contains(&value.len())
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '@' | '.'))
}

fn valid_device_ref(value: &str, prefix: &str) -> bool {
    value.strip_prefix(prefix).is_some_and(|suffix| {
        suffix.len() == 26 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
    })
}

fn tools(diagnostics: bool) -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "list_bots",
            "description": "List Yonder Bots with a direct chat available to the signed-in user.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
        }),
        json!({
            "name": "send_message",
            "description": "Send text to a Yonder Bot in a direct chat. Returns a message ID. Use get_reply to check for its reply.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "botId": { "type": "string", "description": "Bot ID from list_bots or a public Bot @handle." },
                    "message": { "type": "string" },
                },
                "required": ["botId", "message"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "get_reply",
            "description": "Check for the reply to one message sent by this MCP service. Poll the same ID while pending.",
            "inputSchema": {
                "type": "object",
                "properties": { "messageId": { "type": "string" } },
                "required": ["messageId"],
                "additionalProperties": false,
            },
        }),
    ];
    if diagnostics {
        tools.push(json!({
            "name": "device_diagnostics",
            "description": "List your devices or request status, sanitized diagnostics, or an update from one opted-in device.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "enum": ["list", "status", "logs", "update"] },
                    "deviceId": { "type": "string", "description": "Device ID returned by list. Required for status, logs, or update." },
                    "policy": { "enum": ["after_idle", "install_now"], "description": "Update only. Default is after_idle." },
                },
                "required": ["action"],
                "additionalProperties": false,
            },
        }));
        tools.push(json!({
            "name": "device_connector_calendar_probe",
            "description": "Check one opted-in device's authorized calendar in a date range up to 31 days. Returns only the number read and whether more entries are available.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deviceId": { "type": "string" },
                    "connectionId": { "type": "string", "description": "Use when the target device has more than one eligible calendar connection." },
                    "from": { "type": "string", "format": "date", "description": "First calendar date, inclusive." },
                    "to": { "type": "string", "format": "date", "description": "Last calendar date, inclusive." }
                },
                "required": ["deviceId", "from", "to"],
                "additionalProperties": false
            }
        }));
    }
    tools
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
