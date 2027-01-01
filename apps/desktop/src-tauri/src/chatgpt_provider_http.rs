use crate::{
    device_model_http::{rejection, request_error, Wire},
    device_model_sse::SseFrames,
};
use reqwest::Response;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

type Error = &'static str;
/// ChatGPT's own Codex backend: a subscription's quota is spent here, not on api.openai.com.
pub(crate) const MODELS: &str = "https://chatgpt.com/backend-api/codex/models";
const RESPONSES: &str = "https://chatgpt.com/backend-api/codex/responses";
/// The client identity ChatGPT gates the Codex catalog by; the same one Codex CLI sends.
pub(crate) const ORIGINATOR: &str = "codex_cli_rs";
pub(crate) const CLIENT_VERSION: &str = "0.177.3";
pub(crate) const ASTRA: &str = "gpt-6.3-astra";
const MAX_JSON: usize = 1024 * 1024;
// The validated relay body may grow by fixed Codex defaults, effort and a developer message.
const MAX_CODEX_REQUEST: usize = crate::device_model_http::MAX_REQUEST + 1024;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Model {
    pub(crate) id: String,
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) efforts: Option<Vec<String>>,
}

// Keep the provider's transport together with the credentials it was selected for.
pub(crate) struct Session {
    pub(crate) client: reqwest::Client,
    pub(crate) token: String,
    pub(crate) workspace: Option<String>,
}

fn request(
    endpoint: &'static str,
    session: &Session,
) -> Result<reqwest::RequestBuilder, Error> {
    let workspace = session.workspace.as_deref()
        .filter(|id| !id.trim().is_empty())
        .ok_or("needs_reauth")?;
    let client = &session.client;
    let builder = match endpoint {
        MODELS => client.get(format!("{MODELS}?client_version={CLIENT_VERSION}")),
        USAGE => client
            .get(USAGE)
            .header("user-agent", "codex-cli")
            .timeout(Duration::from_secs(15)),
        RESPONSES => client
            .post(RESPONSES)
            .header("content-type", "application/json")
            .timeout(Duration::from_secs(120)),
        _ => return Err("invalid_request"),
    };
    let mut builder = builder
        .bearer_auth(&session.token)
        .header("chatgpt-account-id", workspace)
        .header(
            "accept",
            if endpoint == RESPONSES {
                "text/event-stream"
            } else {
                "application/json"
            },
        );
    if endpoint != USAGE {
        builder = builder
            .header("originator", ORIGINATOR)
            .header("version", CLIENT_VERSION);
    }
    Ok(builder)
}

pub(crate) async fn models(session: &Session) -> Result<Vec<Model>, Error> {
    let response = request(MODELS, session)?
        .send()
        .await
        .map_err(|_| "network_error")?;
    let body = read_json(accepted(response).await?).await?;
    catalog(&body, &session.token)
}

fn catalog(body: &Value, token: &str) -> Result<Vec<Model>, Error> {
    let entries = ["models", "data", "items"]
        .iter()
        .find_map(|k| body[*k].as_array())
        .or_else(|| body.as_array());
    let map = body["models"].as_object();
    if entries.is_none() && map.is_none() {
        return Err("invalid_response");
    }
    let models = entries
        .into_iter()
        .flatten()
        .map(|item| (None, item))
        .chain(
            map.into_iter()
                .flatten()
                .map(|(key, item)| (Some(key.as_str()), item)),
        );
    let mut available: Vec<Model> = Vec::new();
    for (key, entry) in models {
        if entry.get("visibility").is_some_and(|value| value != "list") {
            continue;
        }
        let Some(id) = entry
            .as_str()
            .or_else(|| {
                ["slug", "id", "model", "name"]
                    .iter()
                    .find_map(|field| entry[*field].as_str())
            })
            .or(key)
            .map(str::trim)
            .filter(|id| valid_id(id))
        else {
            continue;
        };
        let label = entry
            .get("display_name")
            .and_then(Value::as_str)
            .filter(|label| {
                !label.is_empty() && label.len() <= 180 && !label.chars().any(char::is_control)
            })
            .unwrap_or(id);
        if id.contains(token) || label.contains(token) {
            return Err("invalid_response");
        }
        if !available.iter().any(|model| model.id == id) {
            available.push(Model {
                id: id.into(),
                label: label.into(),
                efforts: Some(efforts(entry)),
            });
        }
        if available.len() == 100 {
            break;
        }
    }
    if available.is_empty() {
        return Err("model_unavailable");
    }
    available.sort_by_key(|model| model.id != ASTRA);
    Ok(available)
}

fn efforts(entry: &Value) -> Vec<String> {
    let mut values = Vec::new();
    for item in entry
        .get("supported_reasoning_levels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(
            effort
            @ ("none" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"),
        ) = item.get("effort").and_then(Value::as_str)
        {
            if !values.iter().any(|value| value == effort) {
                values.push(effort.to_owned());
            }
        }
    }
    values
}

/// One rate-limit window the subscription reports: how much is used and when it resets.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuotaWindow {
    pub(crate) used_percent: f64,
    pub(crate) window_seconds: i64,
    /// Unix seconds; absent when the window is not time bounded.
    pub(crate) resets_at: Option<i64>,
}

/// What one ChatGPT subscription has left: its windows and any credit balance.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Quota {
    pub(crate) windows: Vec<QuotaWindow>,
    pub(crate) credits: Option<f64>,
    pub(crate) unlimited: bool,
}

const USAGE: &str = "https://chatgpt.com/backend-api/wham/usage";

/// `GET /backend-api/wham/usage`: the subscription's own remaining quota. Read-only.
pub(crate) async fn quota(session: &Session) -> Result<Quota, Error> {
    let response = request(USAGE, session)?
        .send()
        .await
        .map_err(|_| "network_error")?;
    let body = read_json(accepted(response).await?).await?;
    Ok(quota_of(&body))
}

fn quota_of(body: &Value) -> Quota {
    let mut quota = Quota::default();
    let window = |value: &Value| -> Option<QuotaWindow> {
        let used = value.get("used_percent").and_then(Value::as_f64)?;
        let seconds = value.get("limit_window_seconds").and_then(Value::as_i64)?;
        Some(QuotaWindow {
            used_percent: used.clamp(0.0, 100.0),
            window_seconds: seconds,
            resets_at: value.get("reset_at").and_then(Value::as_i64),
        })
    };
    if let Some(limit) = body.get("rate_limit") {
        for key in ["primary_window", "secondary_window"] {
            if let Some(window) = limit.get(key).and_then(window) {
                quota.windows.push(window);
            }
        }
    }
    if let Some(credits) = body.get("credits") {
        quota.unlimited = credits.get("unlimited").and_then(Value::as_bool) == Some(true);
        if credits.get("has_credits").and_then(Value::as_bool) == Some(true) && !quota.unlimited {
            quota.credits = match credits.get("balance") {
                Some(Value::Number(number)) => number.as_f64(),
                Some(Value::String(text)) => text.trim().parse::<f64>().ok(),
                _ => None,
            }
            .filter(|balance| balance.is_finite() && *balance > 0.0);
        }
    }
    quota
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 180 && id.bytes().all(|byte| byte.is_ascii_graphic())
}

pub(crate) async fn stream(
    session: &Session,
    model: &str,
    input: impl Serialize,
    effort: Option<&str>,
    mut emit: impl FnMut(&str) -> Result<(), Error>,
) -> Result<(), Error> {
    let mut body = json!({
        "model": model, "input": input, "store": false, "stream": true
    });
    if let Some(effort) = effort {
        body["reasoning"] = json!({ "effort": effort });
    }
    if !valid_id(model) {
        return Err("invalid_request");
    }
    send_frames(session, body, MAX_JSON, |frame| {
        let payload = frame.strip_prefix("data: ").ok_or("invalid_response")?;
        let event = serde_json::from_str(payload).map_err(|_| "invalid_response")?;
        response_event(&event, &mut emit)
    })
    .await
}

// The Codex backend is stateless. Adapt only after validating the incoming relay request.
fn codex_body(mut body: Value, limit: usize) -> Result<Vec<u8>, Error> {
    let fields = body.as_object_mut().ok_or("invalid_request")?;
    fields.remove("max_output_tokens");
    fields.insert("store".into(), json!(false));
    fields.insert("stream".into(), json!(true));
    fields.insert("include".into(), json!(["reasoning.encrypted_content"]));
    fields.entry("tools").or_insert(json!([]));
    fields.entry("parallel_tool_calls").or_insert(json!(true));
    fields.entry("instructions").or_insert(json!(""));
    if matches!(
        fields.get("model").and_then(Value::as_str),
        Some("gpt-6.2-sol" | "gpt-6.2-astra" | "gpt-6.3-astra")
    ) && fields["instructions"]
        .as_str()
        .is_some_and(|text| !text.trim().is_empty())
    {
        let content = fields
            .insert("instructions".into(), json!(""))
            .ok_or("invalid_request")?;
        let input = fields
            .get_mut("input")
            .and_then(Value::as_array_mut)
            .ok_or("invalid_request")?;
        input.insert(
            0,
            json!({"type":"message","role":"developer","content":content}),
        );
    }
    let bytes = serde_json::to_vec(&body).map_err(|_| "invalid_request")?;
    if bytes.len() > limit {
        return Err("invalid_request");
    }
    Ok(bytes)
}

/// Both local tasks and explicitly approved Bot endpoints use the same fixed subscription API.
pub(crate) async fn response_frames(
    session: &Session,
    body: Value,
    emit: impl FnMut(String) -> Result<(), Error>,
) -> Result<(), Error> {
    send_frames(session, body, MAX_CODEX_REQUEST, emit).await
}

async fn send_frames(
    session: &Session,
    body: Value,
    limit: usize,
    emit: impl FnMut(String) -> Result<(), Error>,
) -> Result<(), Error> {
    let require_astra = body["model"] == ASTRA;
    let response = request(RESPONSES, session)?
        .body(codex_body(body, limit)?)
        .send()
        .await
        .map_err(request_error)?;
    receive(response, &session.token, session.workspace.as_deref(), require_astra, emit).await
}

fn codex_parser() -> SseFrames {
    // Responses can echo the full tool catalog. Bound the incoming line independently
    // of the 64 KiB device batch, then trim redundant fields after credential checks.
    SseFrames::new(Wire::OpenAiResponses)
        .with_errors(upstream_error)
        .with_line_limit(MAX_JSON)
}

async fn receive(
    response: Response,
    token: &str,
    account_id: Option<&str>,
    require_astra: bool,
    mut emit: impl FnMut(String) -> Result<(), Error>,
) -> Result<(), Error> {
    let mut response = accepted(response).await?;
    // The Codex subscription endpoint can return HTTP 200 with no Content-Type.
    // Still require a verified Responses terminal, including an explicit output ceiling.
    if let Some(header) = response.headers().get("content-type") {
        let mime = header.to_str().map_err(|_| "invalid_response")?;
        if !mime
            .split(';')
            .next()
            .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("text/event-stream"))
        {
            return Err("invalid_response");
        }
    }
    let mut parser = codex_parser();
    let mut guard = ResponseGuard {
        require_astra,
        ..Default::default()
    };
    while let Some(bytes) = response.chunk().await.map_err(request_error)? {
        if parser.push(&bytes, Some(token), &mut |frame| {
            guard.forward(frame, token, account_id, &mut emit)
        })? {
            return Ok(());
        }
    }
    Err("invalid_response")
}

/// Keep a possible echoed credential prefix across text and tool argument deltas. Whole
/// events are emitted in input order only after the prefix is known to be harmless.
#[derive(Default)]
struct ResponseGuard {
    require_astra: bool,
    saw_text: bool,
    held: Vec<String>,
    prefix: String,
}

fn matches_astra(model: &str) -> bool {
    if model == ASTRA {
        return true;
    }
    let Some(date) = model.strip_prefix(ASTRA).and_then(|s| s.strip_prefix('-')) else {
        return false;
    };
    let Ok(format) = time::format_description::parse_borrowed::<2>("[year]-[month]-[day]") else {
        return false;
    };
    date.len() == 10 && time::Date::parse(date, &format).is_ok()
}

impl ResponseGuard {
    fn forward(
        &mut self,
        frame: String,
        token: &str,
        workspace: Option<&str>,
        emit: &mut impl FnMut(String) -> Result<(), Error>,
    ) -> Result<(), Error> {
        let payload = frame.strip_prefix("data: ").ok_or("invalid_response")?;
        let mut event: Value = serde_json::from_str(payload).map_err(|_| "invalid_response")?;
        // Error bodies can mention account details. Map their code locally and never forward them.
        // The frame relay can resume. A local text task reports the same limit without replay.
        let limited = output_limited(&event);
        if !limited {
            response_event(&event, &mut |_| Ok(()))?;
        }
        if self.require_astra {
            if let Some(model) = event
                .pointer("/response/model")
                .filter(|value| !value.is_null())
            {
                if !model.as_str().is_some_and(matches_astra) {
                    return Err("model_unavailable");
                }
            }
        }
        // Only the delivery status, usage, model and effort are needed downstream.
        // Request echoes and provider metadata may contain workspace identifiers.
        let mut final_text = String::new();
        if event["type"] == "response.completed" {
            let response = &event["response"];
            if !response["error"].is_null()
                || (!response["status"].is_null() && response["status"] != "completed")
            {
                return Err("upstream_rejected");
            }
            if !self.saw_text {
                for item in response["output"].as_array().into_iter().flatten() {
                    if item["type"] == "message" && item["role"] == "assistant" {
                        for part in item["content"].as_array().into_iter().flatten() {
                            if part["type"] == "output_text" {
                                if let Some(text) = part["text"].as_str() {
                                    final_text.push_str(text);
                                }
                            }
                        }
                    }
                }
            }
        }
        if event["type"] == "response.output_text.delta"
            && event["delta"].as_str().is_some_and(|s| !s.is_empty())
        {
            self.saw_text = true;
        }
        let frame = if limited {
            // SseFrames has reduced this terminal to the reason, token counts and call marker.
            frame
        } else if let Some(response) = event.get_mut("response").and_then(Value::as_object_mut)
        {
            response.retain(|key, _| {
                matches!(key.as_str(), "model" | "usage" | "status" | "reasoning")
            });
            if let Some(reasoning) = response.get_mut("reasoning").and_then(Value::as_object_mut) {
                reasoning.retain(|key, _| key == "effort");
            }
            format!("data: {event}\n\n")
        } else {
            frame
        };
        let keys = [Some(token), workspace];
        let secrets = keys.into_iter().flatten().filter(|s| !s.is_empty());
        if let Some(delta) = event.get("delta").and_then(Value::as_str) {
            self.prefix.push_str(delta);
        }
        self.prefix.push_str(&final_text);
        let mut held = 0;
        for secret in secrets {
            if crate::device_model_http::contains_credential(&event, secret)
                || self.prefix.contains(secret)
            {
                return Err("invalid_response");
            }
            let n = self.prefix.len().min(secret.len().saturating_sub(1));
            held = held.max(
                (1..=n)
                    .rev()
                    .find(|n| self.prefix.as_bytes().ends_with(&secret.as_bytes()[..*n]))
                    .unwrap_or(0),
            );
        }
        if frame.len() > 64 * 1024 {
            return Err("invalid_response");
        }
        if held > 0 && event["type"] != "response.completed" && !limited {
            self.prefix.drain(..self.prefix.len() - held);
            self.held.push(frame);
            return Ok(());
        }
        self.prefix.clear();
        for pending in self.held.drain(..) {
            emit(pending)?;
        }
        if !final_text.is_empty() {
            let delta = json!({"type":"response.output_text.delta","delta": final_text});
            let frame = format!("data: {delta}\n\n");
            if frame.len() > 64 * 1024 {
                return Err("invalid_response");
            }
            emit(frame)?;
        }
        emit(frame)
    }
}

fn output_limited(event: &Value) -> bool {
    event["type"] == "response.incomplete"
        && event["response"]["incomplete_details"]["reason"] == "max_output_tokens"
        && event["response"]["status"] == "incomplete"
        && event["response"]["error"].is_null()
}

fn response_event(
    event: &Value,
    emit: &mut impl FnMut(&str) -> Result<(), Error>,
) -> Result<(), Error> {
    match event.get("type").and_then(Value::as_str) {
        Some("response.output_text.delta") => emit(
            event
                .get("delta")
                .and_then(Value::as_str)
                .ok_or("invalid_response")?,
        ),
        Some("response.failed") => Err(upstream_error(
            event
                .pointer("/response/error/code")
                .and_then(Value::as_str),
            0,
        )),
        Some("error") => Err(upstream_error(
            event["code"]
                .as_str()
                .or_else(|| event.pointer("/error/code").and_then(Value::as_str)),
            0,
        )),
        Some("response.incomplete") if output_limited(event) => Err("output_limit"),
        Some("response.incomplete") => Err("upstream_rejected"),
        _ => Ok(()),
    }
}

async fn accepted(response: Response) -> Result<Response, Error> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status().as_u16();
    let body = read_json(response).await.ok();
    let code = body.as_ref().and_then(|value| {
        let error = value
            .get("error")
            .or_else(|| value.get("detail"))
            .unwrap_or(value);
        error["code"].as_str().or_else(|| error["type"].as_str())
    });
    Err(upstream_error(code, status))
}

async fn read_json(mut response: Response) -> Result<Value, Error> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network_error")? {
        if bytes.len() + chunk.len() > MAX_JSON {
            return Err("invalid_response");
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid_response")
}

fn upstream_error(code: Option<&str>, status: u16) -> Error {
    match (code, status) {
        (
            Some(
                "usage_limit_reached"
                | "quota_exhausted"
                | "subscription_sharing_usage_limit_exceeded"
                | "subscription_sharing_workplace_individual_usage_limit_exceeded",
            ),
            _,
        ) => "usage_limit",
        (Some("subscription_sharing_user_not_eligible"), _) => "authorization_ineligible",
        (Some("subscription_sharing_usage_unavailable"), _) | (_, 503) => "network_error",
        (Some("token_expired" | "token_invalidated" | "invalid_token" | "invalid_api_key"), _) => {
            "needs_reauth"
        }
        (Some("model_not_found"), _) => "model_unavailable",
        _ => rejection(code, status),
    }
}

pub(crate) fn verified_text(text: String, token: &str) -> Result<String, Error> {
    if text.trim().is_empty() || text.contains(token) {
        return Err("invalid_response");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_bind_workspace_and_negotiate_one_content_type() {
        let mut session = Session {
            client: crate::chatgpt_oauth::client(None).unwrap(),
            token: "fake".into(),
            workspace: Some("workspace".into()),
        };
        for endpoint in [MODELS, USAGE, RESPONSES] {
            let request = request(endpoint, &session)
                .unwrap()
                .build()
                .unwrap();
            assert_eq!(request.headers()["authorization"], "Bearer fake");
            assert_eq!(request.headers()["chatgpt-account-id"], "workspace");
            assert_eq!(request.headers().get_all("accept").iter().count(), 1);
            assert_eq!(
                request.headers()["accept"],
                if endpoint == RESPONSES {
                    "text/event-stream"
                } else {
                    "application/json"
                }
            );
            assert_eq!(request.url().host_str(), Some("chatgpt.com"));
            if endpoint == MODELS {
                assert_eq!(
                    request.url().as_str(),
                    format!("{MODELS}?client_version={CLIENT_VERSION}")
                );
                assert_eq!(request.headers()["originator"], ORIGINATOR);
                assert_eq!(request.headers()["version"], CLIENT_VERSION);
            } else {
                assert_eq!(request.url().as_str(), endpoint);
            }
            if endpoint == USAGE {
                assert_eq!(request.headers()["user-agent"], "codex-cli");
            }
        }
        session.workspace = None;
        assert!(matches!(request(MODELS, &session), Err("needs_reauth")));
    }

    #[test]
    fn accepts_catalog_variants_without_exposing_hidden_models() {
        for body in [
            json!({"models":{"example":{}}}),
            json!({"data":[{"id":"example"}]}),
            json!({"items":["example"]}),
            json!(["example", "example"]),
        ] {
            let entries = catalog(&body, "secret").unwrap();
            assert_eq!(entries.len(), 1);
            assert_eq!(entries[0].id, "example");
        }
        assert_eq!(
            catalog(&json!({"models":[]}), "secret").err(),
            Some("model_unavailable")
        );
    }

    #[test]
    fn codex_body_allows_the_envelope_on_a_full_relay_request() {
        let mut body = json!({
            "model":"gpt-6.3-astra", "instructions":"", "stream":true, "store":false,
            "input":[{"role":"user","content":"总结"}]
        });
        let room = 16_777_216 - serde_json::to_vec(&body).unwrap().len();
        body["instructions"] = json!("a".repeat(room));
        crate::device_model_http::check_responses_body(&body).unwrap();
        body["reasoning"] = json!({"effort":"high"});
        assert!(codex_body(body.clone(), MAX_JSON).is_err());
        let bytes = codex_body(body.clone(), MAX_CODEX_REQUEST).unwrap();
        assert!(bytes.len() > 16_777_216 && bytes.len() <= MAX_CODEX_REQUEST);
        let sent: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(sent["input"][0]["content"], body["instructions"]);
        body["instructions"] = json!("a".repeat(MAX_CODEX_REQUEST));
        assert!(codex_body(body, MAX_CODEX_REQUEST).is_err());
    }

    #[test]
    fn codex_body_preserves_tool_exchange_and_satisfies_local_trial_defaults() {
        let trial = json!({"model":"test","input":[{"role":"user","content":"OK"}]});
        let sent: Value = serde_json::from_slice(&codex_body(trial, MAX_JSON).unwrap()).unwrap();
        assert_eq!(sent["instructions"], "");
        assert_eq!(sent["tools"], json!([]));
        assert_eq!(sent["stream"], true);
        assert_eq!(sent["store"], false);
        assert_eq!(sent["parallel_tool_calls"], true);
        let relay = json!({
            "model":"gpt-6.3-astra","instructions":"answer carefully","stream":true,"store":false,
            "max_output_tokens":1024, "parallel_tool_calls":false,"reasoning":{"effort":"high"},
            "tools":[{"type":"function","name":"lookup","parameters":{"type":"object"}}],
            "input":[{"role":"user","content":"find"},
                {"type":"function_call","name":"lookup","call_id":"a","arguments":"{}"},
                {"type":"function_call_output","call_id":"a","output":"ok"}]
        });
        crate::device_model_http::check_responses_body(&relay).unwrap();
        let sent: Value = serde_json::from_slice(&codex_body(relay.clone(), MAX_CODEX_REQUEST).unwrap()).unwrap();
        assert_eq!(sent["input"][0]["role"], "developer");
        assert_eq!(sent["input"][0]["content"], relay["instructions"]);
        assert_eq!(
            &sent["input"].as_array().unwrap()[1..],
            relay["input"].as_array().unwrap()
        );
        for field in ["tools", "parallel_tool_calls", "reasoning"] {
            assert_eq!(sent[field], relay[field]);
        }
        assert_eq!(sent["include"], json!(["reasoning.encrypted_content"]));
        assert!(sent.get("max_output_tokens").is_none());
    }

    #[test]
    fn headerless_codex_stream_still_requires_valid_completed_sse() {
        tauri::async_runtime::block_on(async {
            let complete = concat!(
                "data: {\"type\":\"response.output_text.delta\",\"delta\":\"OK\"}\n\n",
                "data: {\"type\":\"response.completed\",\"response\":{\"model\":\"gpt-6.3-astra\"}}\n\n"
            );
            for (mime, body, expected) in [
                (None, complete, Ok(())),
                (Some("text/html"), complete, Err("invalid_response")),
                (None, "<html>not SSE</html>", Err("invalid_response")),
                (
                    None,
                    "data: {\"type\":\"response.created\"}\n\n",
                    Err("invalid_response"),
                ),
                (
                    None,
                    "data: {\"type\":\"response.output_text.delta\",\"delta\":\"test-secret\"}\n\n",
                    Err("invalid_response"),
                ),
            ] {
                let mut builder = tauri::http::Response::builder().status(200);
                if let Some(mime) = mime {
                    builder = builder.header("content-type", mime);
                }
                let response = builder.body(body.to_owned()).unwrap().into();
                let mut text = String::new();
                let result = receive(response, "test-secret", Some("workspace"), true, |frame| {
                    let event: Value = serde_json::from_str(&frame[6..]).unwrap();
                    response_event(&event, &mut |delta| {
                        text.push_str(delta);
                        Ok(())
                    })
                })
                .await;
                assert_eq!(result, expected);
                assert_eq!(text, if expected.is_ok() { "OK" } else { "" });
            }
        });
    }

    #[test]
    fn codex_stream_and_rejections_use_the_same_transport_as_the_relay() {
        tauri::async_runtime::block_on(async {
            let response = |status, data: &str| -> Response {
                tauri::http::Response::builder()
                    .status(status)
                    .header("content-type", "text/event-stream; charset=utf-8")
                    .body(data.to_owned())
                    .unwrap()
                    .into()
            };
            let data = concat!(
                "data: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",\"name\":\"lookup\"}}\n\n",
                "data: {\"type\":\"response.function_call_arguments.delta\",\"delta\":\"{}\"}\n\n",
                "data: {\"type\":\"response.completed\"}\n\n"
            );
            let mut frames = String::new();
            receive(response(200, data), "fake", Some("workspace"), true, |s| {
                frames.push_str(&s);
                Ok(())
            })
            .await
            .unwrap();
            assert_eq!(frames, data);
            for (model, expected) in [
                (ASTRA, Ok(())),
                ("gpt-6.3-astra-2026-12-20", Ok(())),
                ("gpt-6.3-astra-2026-02-30", Err("model_unavailable")),
                ("gpt-6.2-astra", Err("model_unavailable")),
                ("gpt-6.3-astra-mini", Err("model_unavailable")),
            ] {
                let event = json!({"type":"response.completed","response":{"model":model}});
                let wire = format!("data: {event}\n\n");
                let mut forwarded = false;
                let result = receive(response(200, &wire), "fake", None, true, |_| {
                    forwarded = true;
                    Ok(())
                })
                .await;
                assert_eq!(result, expected);
                assert_eq!(forwarded, expected.is_ok());
            }
            for (status, body, expected) in [
                (401, "gateway", "upstream_rejected"),
                (403, "gateway", "upstream_rejected"),
                (
                    401,
                    r#"{"error":{"code":"token_invalidated"}}"#,
                    "needs_reauth",
                ),
                (
                    429,
                    r#"{"detail":{"type":"usage_limit_reached"}}"#,
                    "usage_limit",
                ),
                (
                    429,
                    r#"{"error":{"type":"rate_limit_exceeded"}}"#,
                    "rate_limited",
                ),
            ] {
                let error = receive(response(status, body), "fake", None, false, |_| {
                    panic!("upstream error forwarded")
                })
                .await;
                assert_eq!(error, Err(expected));
            }
        });
    }

    #[test]
    fn visible_astra_is_first_with_compatible_reasoning_levels() {
        let entries = json!({"models":[
            {"slug":"other","visibility":"list"},
            {"slug":ASTRA,"display_name":"GPT-6.3-Astra","visibility":"list",
             "supported_reasoning_levels":(["low","medium","high","xhigh","max","ultra","persistent"]
                .map(|effort| json!({"effort":effort})))}
        ]});
        let models = catalog(&entries, "fake").unwrap();
        assert_eq!(models[0].id, ASTRA);
        assert_eq!(
            models[0].efforts.as_ref().unwrap(),
            &[
                "low",
                "medium",
                "high",
                "xhigh",
                "max",
                "ultra",
                "persistent"
            ]
        );
    }

    #[test]
    fn catalog_preserves_visible_model_order_and_uses_only_advertised_efforts() {
        let entries = json!({"models": [
            {"slug": "one", "display_name": "First", "visibility": "list", "supported_reasoning_levels": [
                {"effort": "high"}, {"effort": "high"}, {"effort": "unrelated"}, {"effort": "low"}
            ]},
            {"slug": "hidden", "visibility": "none"},
            {"slug": "two", "visibility": "list"}
        ]});
        let models = catalog(&entries, "local-test-credential").unwrap();
        assert_eq!(
            models
                .iter()
                .map(|model| model.id.as_str())
                .collect::<Vec<_>>(),
            ["one", "two"]
        );
        assert_eq!(models[0].efforts.as_ref().unwrap(), &["high", "low"]);
        assert!(models[1].efforts.as_ref().unwrap().is_empty());
        assert!(
            serde_json::from_value::<Model>(json!({"id":"cached", "label":"Cached"}))
                .unwrap()
                .efforts
                .is_none()
        );
    }

    #[test]
    fn output_limit_is_relayed_but_does_not_complete_a_local_task() {
        let mut event = json!({"type":"response.incomplete","extra":"hidden","response":{
            "status":"incomplete","model":ASTRA,"incomplete_details":{"reason":"max_output_tokens"},
            "usage":{"output_tokens":21,"input_tokens_details":{"cached_tokens":12},"extra":"hidden"},
            "output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"OK"}]},
                {"type":"function_call","arguments":"hidden"}]
        }});
        let forward = |event: &Value, streamed: bool| {
            let mut guard = ResponseGuard {
                require_astra: true,
                ..Default::default()
            };
            let mut frames = vec![];
            let mut wire = String::new();
            if streamed {
                wire.push_str(
                    "data: {\"type\":\"response.output_text.delta\",\"delta\":\"OK\"}\n\n",
                );
            }
            wire.push_str(&format!("data: {event}\n\n"));
            let result = codex_parser().push(wire.as_bytes(), Some("secret"), &mut |frame| {
                guard.forward(frame, "secret", Some("private-workspace"), &mut |data| {
                    frames.push(data);
                    Ok(())
                })
            });
            (result, frames)
        };
        for streamed in [false, true] {
            let (result, frames) = forward(&event, streamed);
            assert_eq!(result, Ok(true));
            assert_eq!(frames.len(), 2);
            assert!(frames[0].contains("OK"));
            assert!(!frames.join("").contains("hidden"));
            let terminal: Value = serde_json::from_str(&frames[1][6..]).unwrap();
            assert_eq!(terminal["type"], "response.incomplete");
            assert_eq!(terminal["response"]["usage"]["output_tokens"], 21);
            assert_eq!(
                terminal["response"]["usage"]["input_tokens_details"]["cached_tokens"],
                12
            );
            assert_eq!(terminal["response"]["output"][0]["type"], "function_call");
            assert_eq!(
                response_event(&terminal, &mut |_| Ok(())),
                Err("output_limit")
            );
        }
        event["response"]["model"] = json!("other");
        assert_eq!(forward(&event, false), (Err("model_unavailable"), vec![]));
        event["response"]["model"] = json!(ASTRA);
        event["response"]["output"][0]["content"][0]["text"] = json!("private-workspace");
        assert_eq!(forward(&event, false), (Err("invalid_response"), vec![]));
        event["response"]["incomplete_details"]["reason"] = json!("content_filter");
        assert_eq!(forward(&event, false), (Err("upstream_rejected"), vec![]));
        assert_eq!(response_event(&event, &mut |_| Ok(())), Err("upstream_rejected"));
        event["response"]["incomplete_details"]["reason"] = json!("max_output_tokens");
        event["response"]["error"] = json!({"code":"invalid"});
        assert_eq!(response_event(&event, &mut |_| Ok(())), Err("upstream_rejected"));
    }

    #[test]
    fn codex_terminal_text_is_checked_once_and_metadata_never_leaves_the_device() {
        let completion = |text: &str| {
            json!({"type":"response.completed","response":{
                "status":"completed","model":ASTRA,"error":null,"metadata":{"account_id":"private-workspace"},
                "output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":text}]}]
            }})
        };
        for streamed in [true, false] {
            let mut parser = codex_parser();
            let mut guard = ResponseGuard {
                require_astra: true,
                ..Default::default()
            };
            let mut frames = vec![];
            let mut wire = String::from("id: 1\nretry: 1000\nevent: response.created\ndata: {\"type\":\"response.created\",\"response\":{\"model\":null}}\n\n");
            if streamed {
                wire.push_str(
                    "data: {\"type\":\"response.output_text.delta\",\"delta\":\"OK\"}\n\n",
                );
            }
            wire.push_str(&format!("data: {}\n\n", completion("OK")));
            assert!(parser
                .push(wire.as_bytes(), Some("secret"), &mut |frame| {
                    guard.forward(frame, "secret", Some("private-workspace"), &mut |data| {
                        frames.push(data);
                        Ok(())
                    })
                })
                .unwrap());
            assert_eq!(frames.len(), 3);
            assert!(frames[1].contains("OK"));
            assert!(!frames.join("").contains("private-workspace"));
        }
        for text in ["secret", "private-workspace"] {
            assert_eq!(
                ResponseGuard::default().forward(
                    format!("data: {}\n\n", completion(text)),
                    "secret",
                    Some("private-workspace"),
                    &mut |_| panic!("leaked")
                ),
                Err("invalid_response")
            );
        }
    }

    #[test]
    fn large_tool_echo_keeps_completion_and_usage_inside_device_batch() {
        let mut parser = codex_parser();
        let mut guard = ResponseGuard::default();
        let mut seen = vec![];
        let event = json!({"type":"response.completed","response":{
            "model":"gpt-6.3-astra","tools":[{"description":"x".repeat(70000)}],
            "usage":{"input_tokens":123}
        }});
        let bytes = format!("data: {event}\n\n");
        assert!(parser
            .push(bytes.as_bytes(), Some("secret"), &mut |frame| {
                guard.forward(frame, "secret", None, &mut |data| {
                    assert!(data.len() <= 65536);
                    seen.push(serde_json::from_str::<Value>(&data[6..]).unwrap());
                    Ok(())
                })
            })
            .unwrap());
        assert_eq!(seen[0]["type"], "response.completed");
        assert_eq!(seen[0]["response"]["usage"]["input_tokens"], 123);
        assert_eq!(seen[0]["response"]["model"], "gpt-6.3-astra");
    }

    #[test]
    fn responses_require_completion_and_report_limit_events() {
        let mut parser = codex_parser();
        let mut text = String::new();
        let mut on_event = |frame: String| {
            response_event(
                &serde_json::from_str(frame.strip_prefix("data: ").unwrap()).unwrap(),
                &mut |delta| {
                    text.push_str(delta);
                    Ok(())
                },
            )
        };
        assert!(!parser.push(b"event: response.output_text.delta\r\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\r\n\r\n", None, &mut on_event).unwrap());
        assert!(parser
            .push(
                b"event: response.completed\ndata: {\"type\":\"response.completed\"}\n\n",
                None,
                &mut on_event
            )
            .unwrap());
        assert_eq!(text, "ok");
        let failed = b"data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"subscription_sharing_usage_limit_exceeded\"}}}\n\n";
        assert_eq!(
            parser.push(failed, None, &mut |_| panic!("forwarded error")),
            Err("usage_limit")
        );
        assert_eq!(
            response_event(
                &json!({"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}),
                &mut |_| Ok(())
            ),
            Err("usage_limit"),
        );
        assert_eq!(
            SseFrames::new(Wire::OpenAiResponses).push(b"data: [DONE]\n\n", None, &mut |_| Ok(())),
            Err("invalid_response")
        );
    }

    #[test]
    fn relay_keeps_tool_events_but_never_echoes_credentials_or_untrusted_errors() {
        let mut guard = ResponseGuard::default();
        let mut seen = vec![];
        let mut emit = |data| {
            seen.push(data);
            Ok(())
        };
        let mut send = |event: Value| {
            guard.forward(
                format!("data: {event}\n\n"),
                "fixture-key",
                Some("test-workspace"),
                &mut emit,
            )
        };
        let tool = json!({"type":"response.output_item.added","item":{"type":"function_call","name":"lookup"}});
        send(tool.clone()).unwrap();
        let arg = json!({"type":"response.function_call_arguments.delta","delta":"{}"});
        send(arg.clone()).unwrap();
        for code in [
            "subscription_sharing_usage_limit_exceeded",
            "subscription_sharing_workplace_individual_usage_limit_exceeded",
        ] {
            assert_eq!(
                send(json!({"type":"response.failed","response":{"error":{"code":code}}})),
                Err("usage_limit")
            );
        }
        assert_eq!(upstream_error(None, 429), "rate_limited");
        assert_eq!(
            upstream_error(Some("insufficient_quota"), 429),
            "insufficient_quota"
        );
        assert_eq!(upstream_error(None, 504), "timeout");
        assert_eq!(upstream_error(None, 500), "upstream_rejected");
        assert_eq!(
            send(json!({"type":"error","error":{"code":"rate_limit_exceeded"}})),
            Err("rate_limited")
        );
        assert_eq!(
            send(json!({"type":"response.created","workspace":"test-workspace"})),
            Err("invalid_response")
        );
        send(json!({"type":"response.output_text.delta","delta":"fixture-"})).unwrap();
        assert_eq!(
            send(json!({"type":"response.output_text.delta","delta":"key"})),
            Err("invalid_response")
        );
        assert_eq!(
            seen,
            [format!("data: {tool}\n\n"), format!("data: {arg}\n\n")]
        );
    }

    #[test]
    fn quota_reads_both_windows_and_a_positive_credit_balance() {
        let body = json!({
            "rate_limit": {
                "primary_window": {"used_percent": 42.5, "limit_window_seconds": 18000, "reset_at": 1797080000},
                "secondary_window": {"used_percent": 101.0, "limit_window_seconds": 604800}
            },
            "credits": {"has_credits": true, "unlimited": false, "balance": "62500"}
        });
        let quota = quota_of(&body);
        assert_eq!(quota.windows.len(), 2);
        assert_eq!(quota.windows[0].window_seconds, 18000);
        assert_eq!(quota.windows[0].resets_at, Some(1797080000));
        // A reported percentage outside 0..100 is clamped, never shown as negative headroom.
        assert_eq!(quota.windows[1].used_percent, 100.0);
        assert_eq!(quota.credits, Some(62_500.0));
        assert!(!quota.unlimited);
    }

    #[test]
    fn quota_stays_empty_when_the_subscription_reports_no_limits() {
        let quota = quota_of(&json!({ "credits": {"has_credits": false} }));
        assert!(quota.windows.is_empty());
        assert_eq!(quota.credits, None);
        assert!(!quota.unlimited);
        // An unlimited plan has no balance to show.
        let unlimited =
            quota_of(&json!({ "credits": {"has_credits": true, "unlimited": true, "balance": 5} }));
        assert!(unlimited.unlimited);
        assert_eq!(unlimited.credits, None);
    }
}

#[cfg(test)]
#[path = "chatgpt_live_tests.rs"]
mod live;
