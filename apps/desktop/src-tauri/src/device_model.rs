use crate::{desktop_credentials as credentials, device_model_http::{self as http, Error}};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    future::{poll_fn, Future},
    io::ErrorKind,
    path::PathBuf,
    pin::pin,
    sync::Mutex,
    task::Poll,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};
use tokio::sync::{oneshot, watch};

const MAX_ENDPOINTS: usize = 8;
const MAX_PENDING: usize = 12;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Context {
    pub(crate) owner_id: String,
    pub(crate) device_id: String,
    session_id: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    owner_id: String,
    device_id: String,
    endpoint_id: String,
    revision: u32,
    label: String,
    base_url: String,
    #[serde(default)]
    uses_api_key: bool,
    #[serde(default)]
    protocol: http::Protocol,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    headers: BTreeMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ready {
    stream_idle: bool,
    max_request_bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    protocol: Option<http::Protocol>,
    endpoint_id: String,
    revision: u32,
    label: String,
}

impl Profile {
    fn owned(&self, context: &Context) -> bool {
        self.owner_id == context.owner_id && self.device_id == context.device_id
    }

    fn matches_request(&self, context: &Context, request: &Request) -> bool {
        self.owned(context) && self.endpoint_id == request.endpoint_id
            && self.revision == request.revision && self.protocol == request.protocol
    }

    fn ready(self) -> Ready {
        // The default wire is named explicitly: a reader must not have to guess which of the four
        // a profile means, and the OpenAI chat name is no longer the default spelling.
        Ready {
            stream_idle: true,
            max_request_bytes: http::MAX_REQUEST,
            protocol: Some(self.protocol),
            endpoint_id: self.endpoint_id, revision: self.revision, label: self.label,
        }
    }
}

#[derive(Default)]
pub struct DeviceModelState(Mutex<Active>);

#[derive(Default)]
struct Active {
    context: Option<Context>,
    pending: HashMap<String, Pending>,
    generation: u64,
    scope_change: Option<watch::Sender<()>>,
}

struct Pending {
    endpoint_id: String,
    revision: u32,
    cancel: Option<oneshot::Sender<()>>,
}

impl DeviceModelState {
    pub(crate) fn revoke(&self, context: &Context, grant: &crate::chatgpt_relay::Grant) {
        if let Ok(mut active) = self.0.lock() {
            if scope(&active, context).is_err() { return; }
            for pending in active.pending.values_mut() {
                if pending.endpoint_id == grant.endpoint_id && pending.revision == grant.revision {
                    if let Some(sender) = pending.cancel.take() { let _ = sender.send(()); }
                }
            }
        }
    }


    pub(crate) fn watch_scope(
        &self, window: &WebviewWindow, context: &Context,
    ) -> Result<(u64, watch::Receiver<()>), Error> {
        main_window(window).map_err(|_| "device_unavailable")?;
        let active = self.0.lock().map_err(|_| "device_unavailable")?;
        scope(&active, context).map_err(|_| "device_unavailable")?;
        let changes = active.scope_change.as_ref().ok_or("device_unavailable")?;
        Ok((active.generation, changes.subscribe()))
    }

    pub(crate) fn in_scope<T>(
        &self, context: &Context, generation: u64, work: impl FnOnce() -> Result<T, Error>,
    ) -> Result<T, Error> {
        let active = self.0.lock().map_err(|_| "device_unavailable")?;
        if active.generation != generation || scope(&active, context).is_err() {
            return Err("device_unavailable");
        }
        work()
    }
}

fn safe_id(id: &str) -> bool {
    (1..=100).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn endpoint_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 36 && bytes.iter().enumerate().all(|(i, c)| {
        match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => matches!(*c, b'4' | b'5'),
            19 => matches!(*c, b'8' | b'9' | b'a' | b'b'),
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        }
    })
}

fn main_window(window: &WebviewWindow) -> Result<(), Error> {
    if window.label() != "main" { return Err("endpoint_unavailable"); }
    Ok(())
}

fn scope(active: &Active, context: &Context) -> Result<(), Error> {
    if active.context.as_ref() != Some(context) { return Err("endpoint_unavailable"); }
    Ok(())
}

fn path(app: &AppHandle, protocol: http::Protocol) -> Result<PathBuf, Error> {
    // One file per wire: an older desktop binary must not mistake another wire's profile for its own.
    let file = match protocol {
        http::Protocol::OpenaiChat => "device-model-endpoints-v1.json",
        http::Protocol::OpenaiResponses => "device-model-openai-responses-endpoints-v1.json",
        http::Protocol::AnthropicMessages => "device-model-anthropic-endpoints-v1.json",
        http::Protocol::GeminiNative => "device-model-gemini-endpoints-v1.json",
    };
    app.path().app_local_data_dir().map(|base| base.join(file)).map_err(|_| "endpoint_unavailable")
}

fn read_profiles(app: &AppHandle, protocol: http::Protocol) -> Result<Vec<Profile>, Error> {
    let path = path(app, protocol)?;
    match fs::metadata(&path) {
        Ok(meta) if meta.len() > 256 * 1024 => return Err("endpoint_unavailable"),
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("endpoint_unavailable"),
        _ => {}
    }
    let bytes = fs::read(path).map_err(|_| "endpoint_unavailable")?;
    let profiles: Vec<Profile> = serde_json::from_slice(&bytes).map_err(|_| "endpoint_unavailable")?;
    if profiles.iter().any(|profile| profile.protocol != protocol) { return Err("endpoint_unavailable"); }
    Ok(profiles)
}

fn profiles(app: &AppHandle) -> Result<Vec<Profile>, Error> {
    let mut entries = Vec::new();
    for protocol in [
        http::Protocol::OpenaiChat,
        http::Protocol::OpenaiResponses,
        http::Protocol::AnthropicMessages,
        http::Protocol::GeminiNative,
    ] {
        entries.extend(read_profiles(app, protocol)?);
    }
    Ok(entries)
}

fn save_profiles(app: &AppHandle, profiles: &[Profile], protocol: http::Protocol) -> Result<(), Error> {
    let path = path(app, protocol)?;
    let parent = path.parent().ok_or("endpoint_unavailable")?;
    fs::create_dir_all(parent).map_err(|_| "endpoint_unavailable")?;
    let tmp = path.with_extension("tmp");
    let scoped = profiles.iter().filter(|profile| profile.protocol == protocol).collect::<Vec<_>>();
    let bytes = serde_json::to_vec(&scoped).map_err(|_| "endpoint_unavailable")?;
    fs::write(&tmp, bytes).map_err(|_| "endpoint_unavailable")?;
    fs::rename(tmp, path).map_err(|_| "endpoint_unavailable")
}

fn save_profile_key(app: &AppHandle, profiles: &mut [Profile], index: usize, key: &str) -> Result<(), Error> {
    let profile = &mut profiles[index];
    credentials::store_model_key(&profile.owner_id, &profile.device_id, &profile.endpoint_id, key)?;
    if profile.uses_api_key { return Ok(()); }
    profile.uses_api_key = true;
    let protocol = profile.protocol;
    if let Err(error) = save_profiles(app, profiles, protocol) {
        let profile = &profiles[index];
        credentials::remove_model_key(&profile.owner_id, &profile.device_id, &profile.endpoint_id);
        return Err(error);
    }
    Ok(())
}

#[tauri::command]
pub fn device_model_activate(window: WebviewWindow, state: State<'_, DeviceModelState>, context: Context) -> Result<(), Error> {
    main_window(&window)?;
    if [&context.owner_id, &context.device_id, &context.session_id].iter().any(|v| !safe_id(v)) {
        return Err("endpoint_unavailable");
    }
    let mut active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    if active.context.as_ref() != Some(&context) {
        active.pending.clear();
        active.generation = active.generation.wrapping_add(1);
        active.scope_change = Some(watch::channel(()).0);
        active.context = Some(context);
    }
    Ok(())
}

#[tauri::command]
pub fn device_model_reset(window: WebviewWindow, state: State<'_, DeviceModelState>, context: Context) -> Result<(), Error> {
    main_window(&window)?;
    let mut active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    if active.context.as_ref() == Some(&context) {
        active.pending.clear();
        active.generation = active.generation.wrapping_add(1);
        active.scope_change = None;
        active.context = None;
    }
    Ok(())
}

#[tauri::command]
pub fn device_model_ready(
    window: WebviewWindow, app: AppHandle, state: State<'_, DeviceModelState>, context: Context,
    include_subscriptions: Option<bool>,
) -> Result<Vec<Ready>, Error> {
    main_window(&window)?;
    let active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    scope(&active, &context)?;
    let mut ready: Vec<_> = profiles(&app)?.into_iter().filter(|p| p.owned(&context)).map(Profile::ready).collect();
    if include_subscriptions != Some(true) { return Ok(ready); }
    // A locked subscription store must not take unrelated device endpoints offline.
    if let Ok(Some(provider)) = crate::chatgpt_provider_store::Storage::new(&app,&context).and_then(|store| store.read()) {
        ready.extend(provider.approved().map(|(_, grant, _, label)| Ready {
            stream_idle: true,
            max_request_bytes: http::MAX_REQUEST,
            protocol: Some(http::Protocol::OpenaiResponses),
            endpoint_id: grant.endpoint_id.clone(), revision: grant.revision, label,
        }));
    }
    Ok(ready)
}

#[tauri::command]
pub fn device_model_register(
    window: WebviewWindow, app: AppHandle, state: State<'_, DeviceModelState>, context: Context,
    id: String, base_url: String, label: String, api_key: Option<String>, protocol: Option<http::Protocol>,
    headers: Option<BTreeMap<String, String>>,
) -> Result<Ready, Error> {
    main_window(&window)?;
    let active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    scope(&active, &context)?;
    let base_url = http::local_base(&base_url)?.to_string();
    let protocol = protocol.unwrap_or_default();
    let label = label.trim();
    if !endpoint_id(&id) || label.is_empty() || label.chars().count() > 60
        || label.contains("://") || label.chars().any(char::is_control)
    {
        return Err("endpoint_unavailable");
    }
    let validated_headers = match headers {
        Some(h) => {
            http::validate_headers(&h)?;
            Some(h)
        }
        None => None,
    };
    let mut profiles = profiles(&app)?;
    if let Some(index) = profiles.iter().position(|p| p.owned(&context) && p.base_url == base_url && p.protocol == protocol) {
        if let Some(key) = api_key.as_deref() {
            save_profile_key(&app, &mut profiles, index, key)?;
        }
        if let Some(h) = validated_headers {
            profiles[index].headers = h;
            save_profiles(&app, &profiles, protocol)?;
        }
        return Ok(profiles.swap_remove(index).ready());
    }
    if profiles.iter().any(|p| p.endpoint_id == id)
        || profiles.iter().filter(|p| p.owned(&context)).count() >= MAX_ENDPOINTS
        || profiles.len() >= 128
    {
        return Err("endpoint_unavailable");
    }
    let index = profiles.len();
    profiles.push(Profile {
        owner_id: context.owner_id, device_id: context.device_id,
        endpoint_id: id, revision: 1, label: label.to_owned(), base_url, uses_api_key: false, protocol,
        headers: validated_headers.unwrap_or_default(),
    });
    if let Some(key) = api_key.as_deref() {
        save_profile_key(&app, &mut profiles, index, key)?;
    } else {
        save_profiles(&app, &profiles, protocol)?;
    }
    Ok(profiles.swap_remove(index).ready())
}

#[tauri::command]
pub fn device_model_set_key(
    window: WebviewWindow, app: AppHandle, state: State<'_, DeviceModelState>, context: Context,
    endpoint_id: String, api_key: Option<String>, headers: Option<BTreeMap<String, String>>,
) -> Result<Ready, Error> {
    main_window(&window)?;
    let active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    scope(&active, &context)?;
    let validated_headers = match headers {
        Some(h) => {
            http::validate_headers(&h)?;
            Some(h)
        }
        None => None,
    };
    let mut profiles = profiles(&app)?;
    let index = profiles.iter().position(|p| p.owned(&context) && p.endpoint_id == endpoint_id)
        .ok_or("endpoint_unavailable")?;
    if let Some(key) = api_key.as_deref() {
        save_profile_key(&app, &mut profiles, index, key)?;
    }
    if let Some(h) = validated_headers {
        let protocol = profiles[index].protocol;
        profiles[index].headers = h;
        save_profiles(&app, &profiles, protocol)?;
    }
    Ok(profiles.swap_remove(index).ready())
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Operation { Discover, Chat }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    request_id: String,
    endpoint_id: String,
    revision: u32,
    expires_at_ms: u64,
    #[serde(default)]
    stream_idle: bool,
    operation: Operation,
    #[serde(default)]
    protocol: http::Protocol,
    body: Option<Value>,
}

#[derive(Serialize)]
pub struct ResultData {
    #[serde(skip_serializing_if = "Option::is_none")]
    models: Option<Vec<String>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum NativeFrame {
    Data { data: String },
    Done,
}

// New peers use expiresAt only to admit the request. Both HTTP clients bound blocked reads,
// and the existing cancellation receiver still interrupts the whole operation, including auth.
async fn chat_deadline(
    stream_idle: bool,
    remaining: Duration,
    work: impl Future<Output = Result<(), Error>>,
) -> Result<(), Error> {
    if stream_idle {
        return work.await;
    }
    tokio::time::timeout(remaining.min(Duration::from_secs(120)), work)
        .await.map_err(|_| "timeout")?
        .map_err(|error| match error {
            "frame_bytes" | "total_bytes" => "invalid_response",
            "idle" => "timeout",
            _ => error,
        })
}

#[tauri::command]
pub async fn device_model_execute(
    window: WebviewWindow, app: AppHandle, state: State<'_, DeviceModelState>, context: Context,
    request: Request, channel: Channel<NativeFrame>,
) -> Result<ResultData, Error> {
    main_window(&window)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "timeout")?.as_millis() as u64;
    let remaining = request.expires_at_ms.checked_sub(now).ok_or("timeout")?;
    if !safe_id(&request.request_id) || !endpoint_id(&request.endpoint_id)
        || remaining == 0 || remaining > 125_000
    {
        return Err("endpoint_unavailable");
    }
    let (local, cancel, generation) = {
        let mut active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
        scope(&active, &context)?;
        if active.pending.contains_key(&request.request_id) {
            return Err("endpoint_unavailable");
        }
        if active.pending.len() >= MAX_PENDING {
            return Err("rate_limited");
        }
        let local = match profiles(&app)?.into_iter().find(|p| p.matches_request(&context, &request)) {
            Some(profile) => {
                let base = http::local_base(&profile.base_url)?;
                let key = if profile.uses_api_key {
                    Some(credentials::read_model_key(&profile.owner_id, &profile.device_id, &profile.endpoint_id)?
                        .ok_or("endpoint_unavailable")?)
                } else { None };
                Some((base, key, profile.headers))
            }
            None if request.protocol == http::Protocol::OpenaiResponses && matches!(request.operation, Operation::Chat) => None,
            None => return Err("endpoint_unavailable"),
        };
        let (sender, receiver) = oneshot::channel();
        active.pending.insert(request.request_id.clone(), Pending {
            endpoint_id: request.endpoint_id.clone(), revision:request.revision, cancel:Some(sender),
        });
        (local, receiver, active.generation)
    };
    let deadline = Duration::from_millis(remaining);
    let result = {
        let mut cancel = pin!(cancel);
        let mut work = pin!(async {
            match (local, request.operation) {
                (Some((base, key, headers)), Operation::Discover) if request.body.is_none() => {
                    let models = http::discover(base, deadline.min(Duration::from_secs(30)), request.protocol, key.as_deref(), &headers).await?;
                    Ok(ResultData { models: Some(models) })
                }
                (target, Operation::Chat) => {
                    let emit = |data| channel.send(NativeFrame::Data { data }).map_err(|_| "cancelled");
                    let body = request.body.ok_or("upstream_rejected")?;
                    chat_deadline(request.stream_idle, deadline, async {
                        if let Some((base, key, headers)) = target {
                            http::chat(base, http::STREAM_IDLE, request.protocol, key.as_deref(), &headers, body, emit).await
                        } else {
                            let provider = app.state::<crate::chatgpt_provider_store::ProviderState>();
                            crate::chatgpt_relay::run(&app, &state, &provider, &context, generation,
                                &request.endpoint_id, request.revision, request.protocol, body, emit).await
                        }
                    }).await?;
                    channel.send(NativeFrame::Done).map_err(|_| "cancelled")?;
                    Ok(ResultData { models: None })
                }
                _ => Err("upstream_rejected"),
            }
        });
        poll_fn(|cx| {
            if cancel.as_mut().poll(cx).is_ready() { return Poll::Ready(Err("cancelled")); }
            work.as_mut().poll(cx)
        }).await
    };
    let mut active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    if active.generation != generation {
        return Err("cancelled");
    }
    active.pending.remove(&request.request_id);
    result
}

#[tauri::command]
pub fn device_model_cancel(
    window: WebviewWindow, state: State<'_, DeviceModelState>, context: Context, request_id: String,
) -> Result<(), Error> {
    main_window(&window)?;
    let mut active = state.0.lock().map_err(|_| "endpoint_unavailable")?;
    scope(&active, &context)?;
    if let Some(sender) = active.pending.get_mut(&request_id).and_then(|pending|pending.cancel.take()) {
        let _ = sender.send(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn withdrawing_a_grant_cancels_just_its_active_revision_in_the_owning_session() {
        let context = Context { owner_id:"owner".into(), device_id:"device".into(), session_id:"session".into() };
        let mut active = Active {context:Some(context.clone()), ..Default::default()};
        let mut handles = vec![];
        for (endpoint, revision) in [("A",1), ("B",1), ("A",2)] {
            let (send, receive) = oneshot::channel();
            active.pending.insert(format!("{endpoint}-{revision}"), Pending{
                endpoint_id: endpoint.into(), revision, cancel:Some(send)
            });
            handles.push(receive);
        }
        let device = DeviceModelState(Mutex::new(active));
        let old = crate::chatgpt_relay::Grant{endpoint_id:"A".into(),revision:1,model:Some("one".into())};
        device.revoke(&Context{session_id:"different".into(), ..context.clone()}, &old);
        assert!(handles[0].try_recv().is_err());
        device.revoke(&context,&old);
        assert!(handles[0].try_recv().is_ok());
        assert!(handles[1].try_recv().is_err());
        assert!(handles[2].try_recv().is_err());
    }

    #[test]
    fn only_negotiated_chat_can_outlive_its_start_deadline() {
        let request: Request = serde_json::from_value(serde_json::json!({
            "requestId":"test","endpointId":"abcdefab-0123-4456-8abc-012345abcdef",
            "revision":1,"expiresAtMs":10,"operation":"chat","streamIdle":true
        })).unwrap();
        tauri::async_runtime::block_on(async {
            let deadline = Duration::from_millis(5);
            let work = || async { tokio::time::sleep(Duration::from_millis(50)).await; Ok(()) };
            assert_eq!(chat_deadline(false, deadline, work()).await, Err("timeout"));
            assert_eq!(chat_deadline(request.stream_idle, deadline, work()).await, Ok(()));
        });
    }

    #[test]
    fn accepts_only_explicit_v4_and_v5_endpoint_ids() {
        assert!(endpoint_id("abcdefab-0123-4456-8abc-012345abcdef"));
        assert!(endpoint_id("abcdefab-0123-5456-8abc-012345abcdef"));
        for invalid in [
            "../../data",
            "abcdefab-0123-3456-8abc-012345abcdef",
            "abcdefab-0123-6456-8abc-012345abcdef",
            "abcdefab-0123-4456-7abc-012345abcdef",
        ] {
            assert!(!endpoint_id(invalid));
        }
    }

    #[test]
    fn a_profile_without_a_protocol_is_openai_chat_and_protocol_cannot_override_the_profile() {
        let profile: Profile = serde_json::from_value(serde_json::json!({
            "ownerId":"owner-a","deviceId":"device-a","endpointId":"abcdefab-0123-4456-8abc-012345abcdef",
            "revision":1,"label":"test","baseUrl":"http://127.0.0.1:8788/v1/"
        })).unwrap();
        let context = Context { owner_id: "owner-a".into(), device_id: "device-a".into(), session_id: "test".into() };
        let mut request: Request = serde_json::from_value(serde_json::json!({
            "requestId":"test","endpointId":&profile.endpoint_id,"revision":1,"expiresAtMs":10,"operation":"discover"
        })).unwrap();
        assert!(!request.stream_idle);
        assert!(profile.matches_request(&context, &request));
        request.protocol = http::Protocol::AnthropicMessages;
        assert!(!profile.matches_request(&context, &request));
        // The wire is always named, so no reader has to infer it from a missing field.
        let ready = serde_json::to_value(profile.ready()).unwrap();
        assert_eq!(ready["maxRequestBytes"], 16_777_216);
        assert_eq!(ready["streamIdle"], true);
        assert_eq!(
            ready.get("protocol").and_then(|value| value.as_str()),
            Some("openai-chat")
        );
    }
}
