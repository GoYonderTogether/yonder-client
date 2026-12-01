use crate::{
    device_model_http::{client, Wire},
    device_model_sse::SseFrames,
};
use reqwest::Response;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

type Error = &'static str;
const MODELS: &str = "https://api.openai.com/v1/models";
const RESPONSES: &str = "https://api.openai.com/v1/responses";
const MAX_JSON: usize = 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Model {
    pub(crate) id: String,
    label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) efforts: Option<Vec<String>>,
}

pub(crate) async fn models(token: &str) -> Result<Vec<Model>, Error> {
    let response = client(Duration::from_secs(25))
        .map_err(|_| "network_error")?
        .get(MODELS)
        .bearer_auth(token)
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

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 180 && id.bytes().all(|byte| byte.is_ascii_graphic())
}

pub(crate) async fn stream(
    token: &str,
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
    let body = serde_json::to_vec(&body).map_err(|_| "invalid_request")?;
    if !valid_id(model) || body.len() > MAX_JSON {
        return Err("invalid_request");
    }
    let response = client(Duration::from_secs(120))
        .map_err(|_| "network_error")?
        .post(RESPONSES)
        .bearer_auth(token)
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .body(body)
        .send()
        .await
        .map_err(|_| "network_error")?;
    let mut response = accepted(response).await?;
    if !response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.split(';').next() == Some("text/event-stream"))
    {
        return Err("invalid_response");
    }
    let mut parser = SseFrames::new(Wire::OpenAiResponses);
    while let Some(bytes) = response.chunk().await.map_err(|_| "network_error")? {
        if parser.push(&bytes, Some(token), &mut |frame| {
            let payload = frame.strip_prefix("data: ").ok_or("invalid_response")?;
            let event = serde_json::from_str(payload).map_err(|_| "invalid_response")?;
            response_event(&event, &mut emit)
        })? {
            return Ok(());
        }
    }
    Err("invalid_response")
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
        Some("error") => Err(upstream_error(event.get("code").and_then(Value::as_str), 0)),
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
        .and_then(|value| value.pointer("/error/code"))
        .and_then(Value::as_str);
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
        (Some("model_not_found"), _) | (_, 404) => "model_unavailable",
        _ => "upstream_rejected",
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
        let mut parser = SseFrames::new(Wire::OpenAiResponses);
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
}
