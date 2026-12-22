//! Loopback-only Same-Host Web <-> Desktop bridge (`127.0.0.1:45974..=45979`).
//!
//! Deliberately separate from the opt-in external Bot MCP port (`45973`), which refuses browser
//! origins. This bridge never executes tools, reads files, or writes grants on its own:
//! 1. `/v1/bridge/attest` proves to the cloud that a signed-in Yonder Web tab reached this exact
//!    desktop app over loopback using a single-use cloud-brokered challenge token.
//! 2. `/v1/bridge/focus` raises the main desktop window only when presented with a single-use
//!    cloud-minted `focusNonce` tied to an authenticated same-host handoff.

use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header::{CONTENT_TYPE, HOST, ORIGIN, VARY},
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    net::Ipv4Addr,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use tauri::{async_runtime, AppHandle, Emitter, Manager, State, WebviewWindow, Window, WindowEvent};
use tokio::{net::TcpListener, task::JoinSet, time::timeout};

pub const BRIDGE_MIN_PORT: u16 = 45_974;
pub const BRIDGE_MAX_PORT: u16 = 45_979;
const MAX_CONNECTIONS: usize = 16;
const MAX_REQUEST_BYTES: usize = 16 * 1024;
const MAX_PENDING_CHALLENGES: usize = 32;
const MAX_PENDING_FOCUS: usize = 16;

type Reply = Response<Full<Bytes>>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStarted {
    pub port: u16,
    pub bridge_id: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingChallenge {
    pub challenge_id: String,
    pub web_session_id: String,
    pub web_origin: String,
    pub web_token_hash: String,
    pub expires_at_ms: u64,
}

struct StoredChallenge {
    web_origin: String,
    web_token_hash: String,
    expires_at_ms: u64,
}

struct SharedBridge {
    host_header: String,
    bridge_id: String,
    device_id: String,
    allow_dev_origins: bool,
    challenges: Mutex<HashMap<String, StoredChallenge>>,
    focus_nonces: Mutex<HashMap<String, u64>>,
    on_attested: Arc<dyn Fn(String, String) + Send + Sync>,
    on_focus: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Default)]
pub struct HostBridgeState {
    active: Mutex<Option<ActiveBridge>>,
}

struct ActiveBridge {
    port: u16,
    bridge_id: String,
    shared: Arc<SharedBridge>,
    server: async_runtime::JoinHandle<()>,
}

impl Drop for ActiveBridge {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn require_main(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main window required")
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_bridge_id() -> Result<String, &'static str> {
    use std::fmt::Write;
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "could not generate bridge id")?;
    let mut id = String::with_capacity(39);
    id.push_str("brg_");
    for byte in bytes {
        let _ = write!(id, "{byte:02x}");
    }
    Ok(id)
}

/// Only official Yonder web origins (and localhost/127.0.0.1 in dev builds) may call the bridge.
pub fn is_allowed_origin(origin: &str, allow_dev_origins: bool) -> bool {
    if matches!(origin, "https://yonderbot.net" | "https://yonder.zethai.cn") {
        return true;
    }
    if !allow_dev_origins {
        return false;
    }
    let Some(rest) = origin.strip_prefix("http://") else {
        return false;
    };
    if rest == "localhost" || rest == "127.0.0.1" {
        return true;
    }
    let Some((host, port)) = rest.split_once(':') else {
        return false;
    };
    matches!(host, "localhost" | "127.0.0.1") && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit())
}

fn sha256_hex(input: &str) -> String {
    use std::fmt::Write;
    let digest = Sha256::digest(input.as_bytes());
    let mut hex = String::with_capacity(64);
    for byte in digest {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

async fn bind_first_port() -> Result<(TcpListener, u16), &'static str> {
    for port in BRIDGE_MIN_PORT..=BRIDGE_MAX_PORT {
        if let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await {
            return Ok((listener, port));
        }
    }
    Err("could not bind host bridge port")
}

async fn serve(listener: TcpListener, shared: Arc<SharedBridge>) {
    let mut connections = JoinSet::new();
    loop {
        while connections.try_join_next().is_some() {}
        if connections.len() == MAX_CONNECTIONS {
            let _ = connections.join_next().await;
        }
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        let shared = shared.clone();
        connections.spawn(async move {
            let service = service_fn(move |request| {
                let shared = shared.clone();
                async move { Ok::<_, std::convert::Infallible>(route(request, &shared).await) }
            });
            let _ = http1::Builder::new()
                .keep_alive(false)
                .timer(TokioTimer::new())
                .header_read_timeout(Duration::from_secs(3))
                .serve_connection(TokioIo::new(stream), service)
                .await;
        });
    }
}

async fn route(request: Request<Incoming>, shared: &SharedBridge) -> Reply {
    let headers = request.headers();
    // Anti-DNS-Rebinding: Host must appear once and match 127.0.0.1:<port> verbatim.
    if headers.get_all(HOST).iter().count() != 1
        || headers
            .get(HOST)
            .is_none_or(|value| value.as_bytes() != shared.host_header.as_bytes())
    {
        return empty(StatusCode::FORBIDDEN, None);
    }
    // Anti-CSRF / Cross-Site: Origin must be present and strictly in the Yonder allowlist.
    let origin = match headers.get(ORIGIN).and_then(|value| value.to_str().ok()) {
        Some(value) if is_allowed_origin(value, shared.allow_dev_origins) => value.to_owned(),
        _ => return empty(StatusCode::FORBIDDEN, None),
    };
    let path = request.uri().path().to_owned();
    if request.method() == Method::OPTIONS {
        if !matches!(path.as_str(), "/v1/bridge/attest" | "/v1/bridge/focus") {
            return empty(StatusCode::NOT_FOUND, Some(&origin));
        }
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("access-control-allow-origin", &origin)
            .header("access-control-allow-methods", "POST, OPTIONS")
            .header("access-control-allow-headers", "content-type")
            .header("access-control-allow-private-network", "true")
            .header("access-control-max-age", "600")
            .header(VARY, "Origin, Access-Control-Request-Private-Network")
            .body(Full::default())
            .expect("static preflight headers");
    }
    if request.method() != Method::POST {
        return empty(StatusCode::METHOD_NOT_ALLOWED, Some(&origin));
    }
    if !matches!(path.as_str(), "/v1/bridge/attest" | "/v1/bridge/focus") {
        return empty(StatusCode::NOT_FOUND, Some(&origin));
    }
    if headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_none_or(|value| !value.trim().eq_ignore_ascii_case("application/json"))
    {
        return empty(StatusCode::UNSUPPORTED_MEDIA_TYPE, Some(&origin));
    }
    let body = timeout(
        Duration::from_secs(3),
        Limited::new(request.into_body(), MAX_REQUEST_BYTES).collect(),
    )
    .await;
    let bytes = match body {
        Ok(Ok(collected)) => collected.to_bytes(),
        Ok(Err(_)) => return empty(StatusCode::PAYLOAD_TOO_LARGE, Some(&origin)),
        Err(_) => return empty(StatusCode::REQUEST_TIMEOUT, Some(&origin)),
    };
    let payload: Value = match serde_json::from_slice(&bytes) {
        Ok(value) => value,
        Err(_) => return json_reply(StatusCode::BAD_REQUEST, &origin, json!({ "error": "invalid_json" })),
    };

    if path == "/v1/bridge/attest" {
        return handle_attest(shared, &origin, &payload);
    }
    handle_focus(shared, &origin, &payload)
}

fn handle_attest(shared: &SharedBridge, origin: &str, payload: &Value) -> Reply {
    let Some(challenge_id) = payload.get("challengeId").and_then(Value::as_str) else {
        return json_reply(StatusCode::BAD_REQUEST, origin, json!({ "error": "invalid_arguments" }));
    };
    let Some(web_token) = payload.get("webToken").and_then(Value::as_str) else {
        return json_reply(StatusCode::BAD_REQUEST, origin, json!({ "error": "invalid_arguments" }));
    };
    let now = now_ms();
    let verified = {
        let Ok(mut map) = shared.challenges.lock() else {
            return empty(StatusCode::INTERNAL_SERVER_ERROR, Some(origin));
        };
        map.retain(|_, entry| entry.expires_at_ms > now);
        let Some(entry) = map.get(challenge_id) else {
            return json_reply(StatusCode::FORBIDDEN, origin, json!({ "error": "unknown_challenge" }));
        };
        let origin_matches = entry.web_origin.is_empty() || entry.web_origin == origin;
        let token_hash = sha256_hex(web_token);
        let hash_matches = bool::from(token_hash.as_bytes().ct_eq(entry.web_token_hash.as_bytes()));
        if origin_matches && hash_matches {
            map.remove(challenge_id);
            true
        } else {
            false
        }
    };
    if !verified {
        return json_reply(StatusCode::FORBIDDEN, origin, json!({ "error": "attestation_rejected" }));
    }
    (shared.on_attested)(challenge_id.to_owned(), shared.bridge_id.clone());
    json_reply(
        StatusCode::OK,
        origin,
        json!({
            "attested": true,
            "bridgeId": shared.bridge_id,
            "deviceId": shared.device_id,
        }),
    )
}

fn handle_focus(shared: &SharedBridge, origin: &str, payload: &Value) -> Reply {
    let Some(focus_nonce) = payload.get("focusNonce").and_then(Value::as_str) else {
        return json_reply(StatusCode::BAD_REQUEST, origin, json!({ "error": "invalid_arguments" }));
    };
    let now = now_ms();
    let accepted = {
        let Ok(mut map) = shared.focus_nonces.lock() else {
            return empty(StatusCode::INTERNAL_SERVER_ERROR, Some(origin));
        };
        map.retain(|_, exp| *exp > now);
        let matched_key = map
            .keys()
            .find(|candidate| bool::from(candidate.as_bytes().ct_eq(focus_nonce.as_bytes())))
            .cloned();
        if let Some(key) = matched_key {
            map.remove(&key);
            true
        } else {
            false
        }
    };
    if !accepted {
        return json_reply(StatusCode::FORBIDDEN, origin, json!({ "error": "invalid_focus_nonce" }));
    }
    (shared.on_focus)();
    json_reply(StatusCode::OK, origin, json!({ "focused": true }))
}

fn empty(status: StatusCode, origin: Option<&str>) -> Reply {
    let mut builder = Response::builder().status(status).header("cache-control", "no-store");
    if let Some(origin) = origin {
        builder = builder
            .header("access-control-allow-origin", origin)
            .header("access-control-allow-private-network", "true")
            .header(VARY, "Origin, Access-Control-Request-Private-Network");
    }
    builder.body(Full::default()).expect("static headers")
}

fn json_reply(status: StatusCode, origin: &str, body: Value) -> Reply {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .header("cache-control", "no-store")
        .header("access-control-allow-origin", origin)
        .header("access-control-allow-private-network", "true")
        .header(VARY, "Origin, Access-Control-Request-Private-Network")
        .body(Full::new(Bytes::from(body.to_string())))
        .expect("static json headers")
}

#[tauri::command]
pub async fn host_bridge_start(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, HostBridgeState>,
    device_id: String,
) -> Result<BridgeStarted, &'static str> {
    require_main(&window)?;
    if crate::env_paths::INTERNAL {
        return Err("host bridge disabled in internal builds");
    }
    if device_id.trim().is_empty() || device_id.len() > 128 {
        return Err("invalid device id");
    }
    {
        let active = state.active.lock().map_err(|_| "host bridge unavailable")?;
        if let Some(existing) = active.as_ref() {
            if existing.shared.device_id == device_id {
                return Ok(BridgeStarted {
                    port: existing.port,
                    bridge_id: existing.bridge_id.clone(),
                });
            }
        }
    }
    let (listener, port) = bind_first_port().await?;
    let bridge_id = random_bridge_id()?;
    let emit_app = app.clone();
    let focus_app = app.clone();
    let shared = Arc::new(SharedBridge {
        host_header: format!("127.0.0.1:{port}"),
        bridge_id: bridge_id.clone(),
        device_id,
        allow_dev_origins: cfg!(debug_assertions),
        challenges: Mutex::new(HashMap::new()),
        focus_nonces: Mutex::new(HashMap::new()),
        on_attested: Arc::new(move |challenge_id, bridge_id| {
            let _ = emit_app.emit_to(
                "main",
                "host-bridge-attested",
                json!({ "challengeId": challenge_id, "bridgeId": bridge_id }),
            );
        }),
        on_focus: Arc::new(move || {
            let _ = crate::desktop_tray::show_main(&focus_app);
        }),
    });
    let server = async_runtime::spawn(serve(listener, shared.clone()));
    let mut active = state.active.lock().map_err(|_| "host bridge unavailable")?;
    *active = Some(ActiveBridge {
        port,
        bridge_id: bridge_id.clone(),
        shared,
        server,
    });
    Ok(BridgeStarted { port, bridge_id })
}

#[tauri::command]
pub async fn host_bridge_stop(
    window: WebviewWindow,
    state: State<'_, HostBridgeState>,
) -> Result<(), &'static str> {
    require_main(&window)?;
    let taken = state.active.lock().map_err(|_| "host bridge unavailable")?.take();
    if let Some(mut active) = taken {
        active.server.abort();
        let _ = (&mut active.server).await;
    }
    Ok(())
}

#[tauri::command]
pub fn host_bridge_accept_challenge(
    window: WebviewWindow,
    state: State<'_, HostBridgeState>,
    challenge: IncomingChallenge,
) -> Result<(), &'static str> {
    require_main(&window)?;
    let _ = &challenge.web_session_id;
    let active = state.active.lock().map_err(|_| "host bridge unavailable")?;
    let Some(active) = active.as_ref() else {
        return Ok(());
    };
    let mut challenges = active
        .shared
        .challenges
        .lock()
        .map_err(|_| "host bridge unavailable")?;
    let now = now_ms();
    challenges.retain(|_, entry| entry.expires_at_ms > now);
    if challenges.len() >= MAX_PENDING_CHALLENGES {
        if let Some(oldest) = challenges
            .iter()
            .min_by_key(|(_, entry)| entry.expires_at_ms)
            .map(|(k, _)| k.clone())
        {
            challenges.remove(&oldest);
        }
    }
    challenges.insert(
        challenge.challenge_id,
        StoredChallenge {
            web_origin: challenge.web_origin,
            web_token_hash: challenge.web_token_hash.to_ascii_lowercase(),
            expires_at_ms: challenge.expires_at_ms,
        },
    );
    Ok(())
}

#[tauri::command]
pub fn host_bridge_allow_focus(
    window: WebviewWindow,
    state: State<'_, HostBridgeState>,
    focus_nonce: String,
    expires_at_ms: u64,
) -> Result<(), &'static str> {
    require_main(&window)?;
    let active = state.active.lock().map_err(|_| "host bridge unavailable")?;
    let Some(active) = active.as_ref() else {
        return Ok(());
    };
    let mut nonces = active
        .shared
        .focus_nonces
        .lock()
        .map_err(|_| "host bridge unavailable")?;
    let now = now_ms();
    nonces.retain(|_, exp| *exp > now);
    if nonces.len() >= MAX_PENDING_FOCUS {
        if let Some(oldest) = nonces.iter().min_by_key(|(_, exp)| **exp).map(|(k, _)| k.clone()) {
            nonces.remove(&oldest);
        }
    }
    nonces.insert(focus_nonce, expires_at_ms);
    Ok(())
}

#[tauri::command]
pub fn host_bridge_focus_main(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("main window required".into());
    }
    crate::desktop_tray::show_main(&app)
}

pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "main" && matches!(event, WindowEvent::Destroyed) {
        if let Ok(mut active) = window.state::<HostBridgeState>().active.lock() {
            drop(active.take());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn origin_allowlist_blocks_arbitrary_sites_and_allows_yonder() {
        assert!(is_allowed_origin("https://yonderbot.net", false));
        assert!(is_allowed_origin("https://yonder.zethai.cn", false));
        assert!(!is_allowed_origin("https://evil.example", true));
        assert!(!is_allowed_origin("http://yonderbot.net", true));
        assert!(!is_allowed_origin("http://localhost:5173", false));
        assert!(is_allowed_origin("http://localhost:5173", true));
        assert!(is_allowed_origin("http://127.0.0.1:4180", true));
        assert!(!is_allowed_origin("http://127.0.0.1.evil.com:4180", true));
    }

    #[test]
    fn bridge_enforces_host_origin_pna_and_single_use_challenge_and_focus() {
        tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let addr = listener.local_addr().unwrap();
            let attested = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
            let attested_sink = attested.clone();
            let focused = Arc::new(AtomicBool::new(false));
            let focused_sink = focused.clone();
            let shared = Arc::new(SharedBridge {
                host_header: addr.to_string(),
                bridge_id: "brg_test_12345678".into(),
                device_id: "dev_mac_1".into(),
                allow_dev_origins: false,
                challenges: Mutex::new(HashMap::new()),
                focus_nonces: Mutex::new(HashMap::new()),
                on_attested: Arc::new(move |c, b| attested_sink.lock().unwrap().push((c, b))),
                on_focus: Arc::new(move || focused_sink.store(true, Ordering::SeqCst)),
            });
            let token = "secret-web-token-123";
            shared.challenges.lock().unwrap().insert(
                "chg_1".into(),
                StoredChallenge {
                    web_origin: "https://yonderbot.net".into(),
                    web_token_hash: sha256_hex(token),
                    expires_at_ms: now_ms() + 30_000,
                },
            );
            shared
                .focus_nonces
                .lock()
                .unwrap()
                .insert("focus_once_123".into(), now_ms() + 30_000);

            let task = tauri::async_runtime::spawn(serve(listener, shared.clone()));
            let _ = rustls::crypto::ring::default_provider().install_default();
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap();
            let attest_url = format!("http://{addr}/v1/bridge/attest");
            let focus_url = format!("http://{addr}/v1/bridge/focus");

            // PNA preflight from official origin succeeds with private-network header.
            let preflight = client
                .request(Method::OPTIONS, &attest_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header("access-control-request-private-network", "true")
                .send()
                .await
                .unwrap();
            assert_eq!(preflight.status(), StatusCode::NO_CONTENT);
            assert_eq!(
                preflight.headers().get("access-control-allow-private-network").unwrap(),
                "true"
            );

            // Evil origin rejected (403).
            let evil = client
                .post(&attest_url)
                .header(ORIGIN, "https://evil.example")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "challengeId": "chg_1", "webToken": token }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(evil.status(), StatusCode::FORBIDDEN);

            // DNS rebinding Host header rejected (403).
            let rebind = client
                .post(&attest_url)
                .header(HOST, "evil.127.0.0.1.nip.io")
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "challengeId": "chg_1", "webToken": token }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(rebind.status(), StatusCode::FORBIDDEN);

            // Wrong token rejected.
            let wrong = client
                .post(&attest_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "challengeId": "chg_1", "webToken": "wrong" }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(wrong.status(), StatusCode::FORBIDDEN);

            // Valid attestation succeeds once, then replay fails.
            let ok = client
                .post(&attest_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "challengeId": "chg_1", "webToken": token }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(ok.status(), StatusCode::OK);
            assert_eq!(attested.lock().unwrap().len(), 1);
            let replay = client
                .post(&attest_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "challengeId": "chg_1", "webToken": token }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(replay.status(), StatusCode::FORBIDDEN);

            // Valid focus nonce fires once, then replay fails.
            let focus_ok = client
                .post(&focus_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "focusNonce": "focus_once_123" }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(focus_ok.status(), StatusCode::OK);
            assert!(focused.load(Ordering::SeqCst));
            let focus_replay = client
                .post(&focus_url)
                .header(ORIGIN, "https://yonderbot.net")
                .header(CONTENT_TYPE, "application/json")
                .body(json!({ "focusNonce": "focus_once_123" }).to_string())
                .send()
                .await
                .unwrap();
            assert_eq!(focus_replay.status(), StatusCode::FORBIDDEN);

            task.abort();
        });
    }
}
