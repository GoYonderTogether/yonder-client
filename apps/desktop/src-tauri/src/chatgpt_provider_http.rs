use crate::{
    device_model_http::{client, rejection, request_error, Wire},
    device_model_sse::SseFrames,
};
use reqwest::Response;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

type Error = &'static str;
/// ChatGPT's own Codex backend: a subscription's quota is spent here, not on api.openai.com.
const CODEX_BASE: &str = "https://chatgpt.com/backend-api/codex";
const MODELS: &str = "https://chatgpt.com/backend-api/codex/models";
const RESPONSES: &str = "https://chatgpt.com/backend-api/codex/responses";
/// The client identity ChatGPT gates the Codex catalog by; the same one Codex CLI sends.
pub(crate) const ORIGINATOR: &str = "codex_cli_rs";
pub(crate) const CLIENT_VERSION: &str = "0.159.0";
const MAX_JSON: usize = 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Model {
    pub(crate) id: String,
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) efforts: Option<Vec<String>>,
}

/// ChatGPT's backend takes identity from these headers, not only the bearer: an account id
/// names the workspace, and the originator/version pair is what the catalog is gated by.
fn identity(request: reqwest::RequestBuilder, token: &str, account_id: Option<&str>) -> reqwest::RequestBuilder {
    let request = request
        .bearer_auth(token)
        .header("originator", ORIGINATOR)
        .header("version", CLIENT_VERSION)
        .header("accept", "application/json");
    match account_id.filter(|id| !id.is_empty()) {
        Some(id) => request.header("chatgpt-account-id", id),
        None => request,
    }
}

pub(crate) async fn models(token: &str, account_id: Option<&str>) -> Result<Vec<Model>, Error> {
    let response = identity(
        client(Duration::from_secs(25))
            .map_err(|_| "network_error")?
            .get(MODELS),
        token,
        account_id,
    )
        .send()
        .await
        .map_err(|_| "network_error")?;
    let body = read_json(accepted(response).await?).await?;
    catalog(&body, token)
}

fn catalog(body: &Value, token: &str) -> Result<Vec<Model>, Error> {
    let models = body
        .get("models")
        .and_then(Value::as_array)
        .ok_or("invalid_response")?;
    let mut available: Vec<Model> = Vec::new();
    for entry in models {
        if entry.get("visibility").and_then(Value::as_str) != Some("list") {
            continue;
        }
        let Some(id) = entry
            .get("slug")
            .and_then(Value::as_str)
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
        if let Some(effort @ ("none" | "low" | "medium" | "high" | "xhigh")) =
            item.get("effort").and_then(Value::as_str)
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
pub(crate) async fn quota(token: &str, account_id: Option<&str>) -> Result<Quota, Error> {
    let response = identity(
        client(Duration::from_secs(20))
            .map_err(|_| "network_error")?
            .get(USAGE)
            .header("accept", "application/json")
            .header("user-agent", "codex-cli"),
        token,
        account_id,
    )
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
    token: &str,
    account_id: Option<&str>,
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
    if !valid_id(model) { return Err("invalid_request"); }
    response_frames(token,account_id,&body, |frame| {
        let payload = frame.strip_prefix("data: ").ok_or("invalid_response")?;
        let event = serde_json::from_str(payload).map_err(|_| "invalid_response")?;
        response_event(&event, &mut emit)
    }).await
}

/// Both local tasks and explicitly approved Bot endpoints use the same fixed subscription API.
pub(crate) async fn response_frames(
    token: &str,
    account_id: Option<&str>,
    body: &Value,
    mut emit: impl FnMut(String) -> Result<(), Error>,
) -> Result<(), Error> {
    let body = serde_json::to_vec(body).map_err(|_| "invalid_request")?;
    if body.len() > MAX_JSON {
        return Err("invalid_request");
    }
    let response = identity(
        client(Duration::from_secs(120))
            .map_err(|_| "network_error")?
            .post(RESPONSES)
            .header("content-type", "application/json")
            .header("accept", "text/event-stream"),
        token,
        account_id,
    )
        .body(body)
        .send()
        .await
        .map_err(request_error)?;
    let mut response = accepted(response).await?;
    if !response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(';').next() == Some("text/event-stream"))
    {
        return Err("invalid_response");
    }
    let mut parser = SseFrames::new(Wire::OpenAiResponses).with_errors(upstream_error);
    let mut guard = ResponseGuard::default();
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
    held: Vec<String>,
    prefix: String,
}

impl ResponseGuard {
    fn forward(&mut self, frame: String, token: &str, workspace: Option<&str>,
        emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<(), Error> {
        let payload = frame.strip_prefix("data: ").ok_or("invalid_response")?;
        let event: Value = serde_json::from_str(payload).map_err(|_| "invalid_response")?;
        // Error bodies can mention account details. Map their code locally and never forward them.
        response_event(&event, &mut |_| Ok(()))?;
        let keys = [Some(token), workspace];
        let secrets = keys.into_iter().flatten().filter(|s| !s.is_empty());
        if let Some(delta) = event.get("delta").and_then(Value::as_str) {
            self.prefix.push_str(delta);
        }
        let mut held = 0;
        for secret in secrets {
            if crate::device_model_http::contains_credential(&event, secret) || self.prefix.contains(secret) {
                return Err("invalid_response");
            }
            let n = self.prefix.len().min(secret.len().saturating_sub(1));
            held = held.max((1..=n).rev().find(|n| self.prefix.as_bytes().ends_with(&secret.as_bytes()[..*n])).unwrap_or(0));
        }
        if held > 0 && event["type"] != "response.completed" {
            self.prefix.drain(..self.prefix.len()-held);
            self.held.push(frame);
            return Ok(());
        }
        self.prefix.clear();
        for pending in self.held.drain(..) { emit(pending)?; }
        emit(frame)
    }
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
            event["code"].as_str().or_else(|| event.pointer("/error/code").and_then(Value::as_str)), 0,
        )),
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
    let code = body
        .as_ref()
        .and_then(|value| value["error"]["code"].as_str().or_else(|| value["error"]["type"].as_str()));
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
                "subscription_sharing_usage_limit_exceeded"
                | "subscription_sharing_workplace_individual_usage_limit_exceeded",
            ),
            _,
        ) => "usage_limit",
        (Some("subscription_sharing_user_not_eligible"), _) | (_, 403) => {
            "authorization_ineligible"
        }
        (Some("subscription_sharing_usage_unavailable"), _) | (_, 503) => "network_error",
        (_, 401) => "needs_reauth",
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
    fn responses_require_completion_and_report_limit_events() {
        let mut parser = SseFrames::new(Wire::OpenAiResponses).with_errors(upstream_error);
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
        assert_eq!(parser.push(failed, None, &mut |_| panic!("forwarded error")), Err("usage_limit"));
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
        let mut emit = |data| { seen.push(data); Ok(()) };
        let mut send = |event: Value| guard.forward(format!("data: {event}\n\n"), "fixture-key", Some("test-workspace"), &mut emit);
        let tool = json!({"type":"response.output_item.added","item":{"type":"function_call","name":"lookup"}});
        send(tool.clone()).unwrap();
        let arg = json!({"type":"response.function_call_arguments.delta","delta":"{}"});
        send(arg.clone()).unwrap();
        for code in ["subscription_sharing_usage_limit_exceeded","subscription_sharing_workplace_individual_usage_limit_exceeded"] {
            assert_eq!(send(json!({"type":"response.failed","response":{"error":{"code":code}}})), Err("usage_limit"));
        }
        assert_eq!(upstream_error(None, 429), "rate_limited");
        assert_eq!(upstream_error(Some("insufficient_quota"), 429), "insufficient_quota");
        assert_eq!(upstream_error(None, 504), "timeout");
        assert_eq!(upstream_error(None, 500), "upstream_rejected");
        assert_eq!(send(json!({"type":"error","error":{"code":"rate_limit_exceeded"}})), Err("rate_limited"));
        assert_eq!(send(json!({"type":"response.created","workspace":"test-workspace"})),Err("invalid_response"));
        send(json!({"type":"response.output_text.delta","delta":"fixture-"})).unwrap();
        assert_eq!(send(json!({"type":"response.output_text.delta","delta":"key"})),Err("invalid_response"));
        assert_eq!(seen,[format!("data: {tool}\n\n"),format!("data: {arg}\n\n")]);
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
        let unlimited = quota_of(&json!({ "credits": {"has_credits": true, "unlimited": true, "balance": 5} }));
        assert!(unlimited.unlimited);
        assert_eq!(unlimited.credits, None);
    }
}
