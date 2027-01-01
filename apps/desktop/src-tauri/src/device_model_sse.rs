//! The SSE parser behind one device-local chat call: it collects a provider's answer into whole
//! events, bounds it, and refuses anything a credential could be reflected through. The webview
//! relays what it emits; the server decides which frame ends the answer.
//!
//! An OpenAI answer ends at `[DONE]`, which the webview sends together with its end. An Anthropic
//! answer ends at `message_stop`, which must be a real frame whose `event:` name matches its body;
//! only then does the parser report the terminal.

use crate::device_model_http::{Wire, contains_credential, rejection};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub type Error = &'static str;
const MAX_FRAME: usize = 64 * 1024;
const MAX_STREAM: usize = 2 * 1024 * 1024;

/// Collects a provider's SSE answer and hands the webview only the frames it may relay: whole
/// events, never a credential the endpoint reflected back.
pub struct SseFrames {
    wire: Wire,
    reject: fn(Option<&str>, u16) -> Error,
    max_line: usize,
    line: Vec<u8>,
    event: Option<(String, Option<String>)>,
    event_name: Option<String>,
    total: usize,
    text: BTreeMap<(u64, u64), String>,
    gemini_finished: bool,
}

impl SseFrames {
    pub fn new(wire: Wire) -> Self {
        // Responses can echo the answer in one upstream event. Validate before reducing it
        // to relay frames, with the same total input bound as every other wire.
        let max_line = if wire == Wire::OpenAiResponses { 1024 * 1024 } else { MAX_FRAME - 3 };
        Self { wire, max_line, reject: rejection, line: Vec::new(), event: None, event_name: None, total: 0, text: BTreeMap::new(), gemini_finished: false }
    }

    pub fn with_errors(mut self, reject: fn(Option<&str>, u16) -> Error) -> Self {
        self.reject = reject;
        self
    }

    pub fn push(&mut self, chunk: &[u8], key: Option<&str>, emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<bool, Error> {
        self.total += chunk.len();
        if self.total > MAX_STREAM { return Err("total_bytes"); }
        for byte in chunk {
            if *byte != b'\n' {
                if self.line.len() >= self.max_line { return Err("frame_bytes"); }
                self.line.push(*byte);
                continue;
            }
            let line = std::str::from_utf8(&self.line).map_err(|_| "invalid_response")?.trim_end_matches('\r');
            if line.is_empty() {
                let event_name = self.event_name.take();
                if let Some((event, kind)) = self.event.take() {
                    if matches!(self.wire, Wire::OpenAi | Wire::Gemini) {
                        if event == "[DONE]" {
                            if self.wire == Wire::Gemini && !self.gemini_finished { return Err("invalid_response"); }
                            return Ok(true);
                        }
                        emit(format!("data: {event}\n\n"))?;
                    } else {
                        let kind = kind.as_deref().ok_or("invalid_response")?;
                        if event_name.as_deref().is_some_and(|name| name != kind) { return Err("invalid_response"); }
                        if self.wire == Wire::OpenAiResponses {
                            if matches!(kind, "response.completed" | "response.incomplete") {
                                return self.terminal(&event, kind == "response.incomplete", emit);
                            }
                            if event.len() + 8 > MAX_FRAME || matches!(kind,
                                "response.output_text.done" | "response.content_part.done" | "response.output_item.done")
                            {
                                self.response_event(&event, kind, emit)?;
                            } else {
                                emit(format!("data: {event}\n\n"))?;
                            }
                            self.line.clear();
                            continue;
                        }
                        // Only a real message_stop signals success; the bridge emits its canonical frame in the terminal batch.
                        if kind == "message_stop" { return Ok(true); }
                        let frame = format!("event: {kind}\ndata: {event}\n\n");
                        if frame.len() > MAX_FRAME { return Err("frame_bytes"); }
                        emit(frame)?;
                    }
                }
            } else if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if self.event.is_some() { return Err("invalid_response"); }
                let mut kind = None;
                if !matches!(self.wire, Wire::OpenAi | Wire::Gemini) || data != "[DONE]" {
                    let parsed: Value = serde_json::from_str(data).map_err(|_| "invalid_response")?;
                    if !parsed.is_object() || key.is_some_and(|key| contains_credential(&parsed, key)) {
                        return Err("invalid_response");
                    }
                    // A provider can end the stream right after an error. Return the safe
                    // code now, before the frame can be buffered or forwarded as output.
                    if !parsed["error"].is_null() || !parsed["response"]["error"].is_null()
                        || matches!(parsed["type"].as_str(), Some("error" | "response.failed")) {
                        let error = parsed.pointer("/response/error").or_else(|| parsed.get("error")).unwrap_or(&parsed);
                        let code = error["code"].as_str().or_else(|| error["type"].as_str());
                        let status = error["code"].as_u64().and_then(|n| u16::try_from(n).ok()).unwrap_or(0);
                        return Err((self.reject)(code, status));
                    }
                    if self.wire == Wire::OpenAiResponses && parsed["type"] == "response.output_text.delta" {
                        let key = (index(&parsed, "output_index")?, index(&parsed, "content_index")?);
                        let delta = parsed["delta"].as_str().ok_or("invalid_response")?;
                        if !delta.is_empty() { self.text.entry(key).or_default().push_str(delta); }
                    }
                    if self.wire == Wire::Gemini {
                        self.gemini_finished |= parsed.pointer("/candidates/0/finishReason")
                            .and_then(Value::as_str).is_some_and(|reason| !reason.is_empty());
                    } else if self.wire != Wire::OpenAi {
                        let name = parsed.get("type").and_then(Value::as_str).ok_or("invalid_response")?;
                        if name.is_empty() || name.len() > 64 || !name.bytes().all(|c| {
                            c.is_ascii_lowercase() || c == b'_' || (self.wire == Wire::OpenAiResponses && c == b'.')
                        }) {
                            return Err("invalid_response");
                        }
                        kind = Some(name.to_owned());
                    }
                }
                self.event = Some((data.to_owned(), kind));
            } else if let Some(name) = line.strip_prefix("event:").filter(|_| self.wire != Wire::OpenAi) {
                if self.event_name.is_some() || name.len() > 65 { return Err("invalid_response"); }
                self.event_name = Some(name.trim().to_owned());
            } else if self.wire == Wire::OpenAiResponses && (line.starts_with("id:") || line.starts_with("retry:")) {
                // SSE transport metadata is not part of the event payload.
            } else if !line.starts_with(':') {
                return Err("invalid_response");
            }
            self.line.clear();
        }
        Ok(false)
    }

    pub fn finish(&self) -> Result<(), Error> {
        // Gemini may end at HTTP EOF after a finishReason and a separate usage event.
        if self.gemini_finished && self.line.is_empty() && self.event.is_none() && self.event_name.is_none() {
            return Ok(());
        }
        Err(if self.text.is_empty() { "invalid_response" } else { "connection_interrupted" })
    }

    // A text snapshot can be the first delivery of this part, or can include a missing
    // suffix. Never deduplicate by searching other items or by guessing a word boundary.
    fn snapshot(&mut self, output: u64, content: u64, text: &Value, missing: &mut String) -> Result<(), Error> {
        let sent = self.text.entry((output, content)).or_default();
        let whole = text.as_str().ok_or("invalid_response")?;
        let suffix = whole.strip_prefix(sent.as_str()).ok_or("invalid_response")?;
        missing.push_str(suffix);
        sent.push_str(suffix);
        Ok(())
    }

    fn message_text(&mut self, item: &Value, output: u64, missing: &mut String) -> Result<(), Error> {
        let parts = item["content"].as_array().ok_or("invalid_response")?;
        for (i, part) in parts.iter().enumerate() {
            if part["type"] == "output_text" {
                self.snapshot(output, i as u64, &part["text"], missing)?;
            }
        }
        Ok(())
    }

    fn response_event(&mut self, raw: &str, kind: &str, emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<(), Error> {
        let mut event: Value = serde_json::from_str(raw).map_err(|_| "invalid_response")?;
        let output = index(&event, "output_index")?;
        let content = index(&event, "content_index")?;
        let mut missing = String::new();
        match kind {
            "response.output_text.delta" => missing.push_str(event["delta"].as_str().ok_or("invalid_response")?),
            "response.output_text.done" => self.snapshot(output, content, &event["text"], &mut missing)?,
            "response.content_part.done" if event["part"]["type"] == "output_text" =>
                self.snapshot(output, content, &event["part"]["text"], &mut missing)?,
            "response.output_item.done" if event["item"]["type"] == "message" && event["item"]["role"] == "assistant" => {
                self.message_text(&event["item"], output, &mut missing)?;
                // Retain the item identity for the adapter's duplicate/alias checks.
                event["item"].as_object_mut().unwrap().remove("content");
            }
            "response.created" | "response.in_progress" if event["response"].is_object() => {
                event["response"].as_object_mut().unwrap()
                    .retain(|key, _| matches!(key.as_str(), "status" | "usage" | "model"));
                return send_frame(&event, emit);
            }
            _ => return send_frame(&event, emit),
        }
        text_frames(&missing, &event["response"]["model"], emit)?;
        if kind == "response.output_item.done" { send_frame(&event, emit)?; }
        Ok(())
    }

    // Terminal responses may echo instructions or incomplete tool arguments. Never turn
    // a length stop into a successful call or forward a partially generated batch.
    fn terminal(&mut self, raw: &str, limited: bool, emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<bool, Error> {
        let event: Value = serde_json::from_str(raw).map_err(|_| "invalid_response")?;
        let response = &event["response"];
        if !limited && event.get("response").is_none() {
            send_frame(&json!({"type":"response.completed"}), emit)?;
            return Ok(true);
        }
        let status = if limited { "incomplete" } else { "completed" };
        if !response.is_object() || (!limited && !response["incomplete_details"].is_null())
            || (limited && response["incomplete_details"]["reason"] != "max_output_tokens")
            || !response["error"].is_null()
            || (!response["status"].is_null() && response["status"] != status)
        {
            return Err("upstream_rejected");
        }
        let mut safe = json!({"status":status});
        if limited {
            safe["incomplete_details"] = json!({"reason":"max_output_tokens"});
        } else if let Some(effort) = response["reasoning"]["effort"].as_str() {
            safe["reasoning"] = json!({"effort":effort});
        }
        if let Some(model) = response["model"].as_str() {
            safe["model"] = json!(model);
        } else if !response["model"].is_null() {
            return Err("invalid_response");
        }
        for field in ["input_tokens", "output_tokens", "total_tokens"] {
            if let Some(count) = response["usage"][field].as_u64() {
                safe["usage"][field] = json!(count);
            }
        }
        for key in ["cached_tokens", "cache_write_tokens"] {
            if let Some(count) = response["usage"]["input_tokens_details"][key].as_u64() {
                safe["usage"]["input_tokens_details"][key] = json!(count);
            }
        }
        let mut missing = String::new();
        if let Some(output) = response.get("output") {
            let items = output.as_array().ok_or("invalid_response")?;
            let mut summary = Vec::new();
            for (i, item) in items.iter().enumerate() {
                let kind = item["type"].as_str().ok_or("invalid_response")?;
                if kind == "message" && item["role"] == "assistant" {
                    self.message_text(item, i as u64, &mut missing)?;
                }
                let mut record = json!({"type":kind});
                if !limited && kind == "function_call" {
                    for field in ["id", "call_id", "name", "status", "arguments"] {
                        if let Some(value) = item.get(field) { record[field] = value.clone(); }
                    }
                }
                if !limited || kind == "function_call" { summary.push(record); }
            }
            safe["output"] = Value::Array(summary);
        }
        text_frames(&missing, &safe["model"], emit)?;
        send_frame(&json!({"type":event["type"],"response":safe}), emit)?;
        Ok(true)
    }
}

fn index(event: &Value, key: &str) -> Result<u64, Error> {
    event.get(key).map_or(Ok(0), |value| value.as_u64().ok_or("invalid_response"))
}

fn send_frame(event: &Value, emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<(), Error> {
    let frame = format!("data: {event}\n\n");
    if frame.len() > MAX_FRAME { return Err("frame_bytes"); }
    emit(frame)
}

// Split only validated text, never serialized JSON. Each source byte can become at
// most six bytes inside a JSON string. Keep a character whole at the cut.
fn text_frames(mut text: &str, model: &Value, emit: &mut impl FnMut(String) -> Result<(), Error>) -> Result<(), Error> {
    if text.is_empty() { return Ok(()); }
    let mut event = json!({"type":"response.output_text.delta","delta":""});
    // Check the actual terminal model before emitting any synthesized answer.
    if !model.is_null() { event["response"]["model"] = model.clone(); }
    let overhead = event.to_string().len() + 8;
    if overhead > MAX_FRAME / 2 { return Err("frame_bytes"); }
    let bytes = (MAX_FRAME - overhead) / 6;
    while !text.is_empty() {
        let cut = text.floor_char_boundary(bytes);
        if cut == 0 { return Err("frame_bytes"); }
        event["delta"] = json!(&text[..cut]);
        send_frame(&event, emit)?;
        text = &text[cut..];
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn responses_split_only_verified_text_and_keep_the_limit_or_completion() {
        let text = "中🪐\"\\\n\u{1}".repeat(7000);
        let item = json!({"type":"message","role":"assistant","content":[{"type":"output_text","text":text}]});
        for limited in [false, true] {
            for streamed in [false, true] {
                let mut parser = SseFrames::new(Wire::OpenAiResponses);
                let mut output = String::new();
                let mut terminal = None;
                let mut send = |event: Value| {
                    let bytes = format!("data: {event}\n\n");
                    parser.push(bytes.as_bytes(), None, &mut |data| {
                        assert!(data.len() <= MAX_FRAME);
                        let frame: Value = serde_json::from_str(&data[6..]).unwrap();
                        match frame["type"].as_str().unwrap() {
                            "response.output_text.delta" => output.push_str(frame["delta"].as_str().unwrap()),
                            "response.incomplete" | "response.completed" => assert!(terminal.replace(frame).is_none()),
                            _ => assert!(!data.contains("中🪐")),
                        }
                        Ok(())
                    })
                };
                if streamed {
                    assert_eq!(send(json!({"type":"response.output_text.delta","delta":text})), Ok(false));
                    assert_eq!(send(json!({"type":"response.output_text.done","text":text})), Ok(false));
                    assert_eq!(send(json!({"type":"response.content_part.done","part":item["content"][0]})), Ok(false));
                    assert_eq!(send(json!({"type":"response.output_item.done","item":item})), Ok(false));
                }
                let kind = if limited { "response.incomplete" } else { "response.completed" };
                let mut end = json!({"type":kind,"response":{"model":"fixture","output":[item],"usage":{"output_tokens":99}}});
                if limited { end["response"]["incomplete_details"] = json!({"reason":"max_output_tokens"}); }
                assert_eq!(send(end), Ok(true));
                assert_eq!(output, text);
                let terminal = terminal.unwrap();
                assert_eq!(terminal["type"], kind);
                assert_eq!(terminal["response"]["usage"]["output_tokens"], 99);
                assert_eq!(terminal["response"]["model"], "fixture");
            }
        }
    }

    #[test]
    fn repeated_text_belongs_to_its_own_part_and_tool_identity_survives_the_terminal() {
        let mut parser = SseFrames::new(Wire::OpenAiResponses);
        let mut frames = vec![];
        let mut send = |event: Value| {
            parser.push(format!("data: {event}\n\n").as_bytes(), None, &mut |data| {
                frames.push(serde_json::from_str::<Value>(&data[6..]).unwrap());
                Ok(())
            })
        };
        let whole = "文".repeat(24_000);
        send(json!({"type":"response.output_text.delta","output_index":1,"delta":"文"})).unwrap();
        send(json!({"type":"response.output_text.done","output_index":1,"text":whole})).unwrap();
        let part = json!({"type":"output_text","text":whole});
        send(json!({"type":"response.content_part.done","output_index":1,"content_index":1,"part":part})).unwrap();
        let call = json!({"type":"function_call","id":"c","name":"read","arguments":"{}","call_id":"id","status":"completed"});
        let output = json!([call,{"type":"message","role":"assistant","content":[part,part]}]);
        assert_eq!(send(json!({"type":"response.completed","response":{"output":output}})), Ok(true));
        assert_eq!(frames.iter().filter_map(|f| f["delta"].as_str()).collect::<String>(), whole.repeat(2));
        assert_eq!(frames.last().unwrap()["response"]["output"][0], call);
    }

    #[test]
    fn unverified_large_items_cannot_become_text_and_stream_bytes_stay_bounded() {
        let mut parser = SseFrames::new(Wire::OpenAiResponses);
        let event = json!({"type":"response.output_item.done", "item":{"type":"function_call", "arguments":"x".repeat(MAX_FRAME)}});
        let wire = format!("data: {event}\n\n");
        assert_eq!(parser.push(wire.as_bytes(), None, &mut |_| panic!()), Err("frame_bytes"));
        let mut parser = SseFrames::new(Wire::OpenAiResponses);
        let delta = json!({"type":"response.output_text.delta","delta":"x".repeat(MAX_FRAME)+"secret"});
        assert_eq!(parser.push(format!("data: {delta}\n\n").as_bytes(), Some("secret"), &mut |_| panic!()), Err("invalid_response"));
        assert_eq!(parser.push(&vec![b' '; MAX_STREAM + 1], None, &mut |_| panic!()), Err("total_bytes"));
    }

    #[test]
    fn gemini_accepts_eof_only_after_a_complete_finish_frame_and_retains_usage() {
        let mut parser = SseFrames::new(Wire::Gemini);
        let mut frames = vec![];
        assert!(parser.finish().is_err());
        let wire = concat!("data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\n",
            "data: {\"usageMetadata\":{\"candidatesTokenCount\":2}}\n\n");
        assert_eq!(parser.push(wire.as_bytes(), None, &mut |data| { frames.push(data); Ok(()) }), Ok(false));
        assert_eq!(parser.finish(), Ok(()));
        assert_eq!(frames.len(), 2);
        assert!(frames[1].contains("usageMetadata"));
        assert_eq!(parser.push(b"data: {", None, &mut |_| panic!()), Ok(false));
        assert!(parser.finish().is_err());
    }

    #[test]
    fn frames_are_bounded_and_split_chunks_wait_for_a_complete_event() {
        let mut parser = SseFrames::new(Wire::OpenAi);
        let mut frames = Vec::new();
        let mut emit = |frame| { frames.push(frame); Ok(()) };
        assert!(!parser.push(b"data: {\"choices\":[]}", None, &mut emit).unwrap());
        assert!(parser.push(b"\r\n\r\ndata: [DONE]\n\n", None, &mut emit).unwrap());
        assert_eq!(frames, vec!["data: {\"choices\":[]}\n\n"]);
        assert!(SseFrames::new(Wire::OpenAi).push(&vec![b'a'; MAX_FRAME + 5], None, &mut |_| Ok(())).is_err());
        assert!(SseFrames::new(Wire::OpenAi).push(b"data: not-json\n\n", None, &mut |_| Ok(())).is_err());
    }

    /// Anthropic frames keep their `event:` line, and `message_stop` ends the call: it is the last
    /// frame the server expects, and the one it holds back until it reads our end.
    #[test]
    fn anthropic_frames_keep_their_event_name_and_send_message_stop() {
        let mut parser = SseFrames::new(Wire::Anthropic);
        let mut frames = Vec::new();
        let mut emit = |frame| { frames.push(frame); Ok(()) };
        let text = concat!(
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hi\"}}\n\n",
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"
        );
        assert!(parser.push(text.as_bytes(), None, &mut emit).unwrap());
        assert_eq!(frames, vec![
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"hi\"}}\n\n",
        ]);
    }

    #[test]
    fn anthropic_terminal_must_be_real_and_match_its_event() {
        let frame = |data: &str| SseFrames::new(Wire::Anthropic).push(data.as_bytes(), None, &mut |_| Ok(()));
        assert_eq!(frame("data: [DONE]\n\n"), Err("invalid_response"));
        assert_eq!(frame("event: message_stop\ndata: {\"type\":\"ping\"}\n\n"), Err("invalid_response"));
        assert_eq!(frame("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"), Ok(true));
    }

    #[test]
    fn error_frames_never_enter_output_or_lose_their_cause_on_eof() {
        for (wire, payload, expected) in [
            (Wire::OpenAi, r#"{"error":{"code":"insufficient_quota","message":"private"}}"#, "insufficient_quota"),
            (Wire::OpenAi, r#"{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}"#, "rate_limited"),
            (Wire::OpenAiResponses, r#"{"type":"response.failed","response":{"error":{"code":"request_timeout"}}}"#, "timeout"),
            (Wire::Anthropic, r#"{"type":"error","error":{"type":"rate_limit_error"}}"#, "rate_limited"),
            (Wire::Anthropic, r#"{"type":"error","error":{"message":"private"}}"#, "upstream_rejected"),
        ] {
            let input = format!("data: {payload}\n\n");
            let result = SseFrames::new(wire).push(input.as_bytes(), None, &mut |_| panic!("forwarded error"));
            assert_eq!(result, Err(expected));
        }
    }

    #[test]
    fn a_reflected_credential_is_never_emitted() {
        let mut frames = SseFrames::new(Wire::OpenAi);
        let reflection = concat!(r#"data: {"choices":[{"delta":{"content":"Bearer synthetic-test-key"}}]}"#, "\n\n");
        assert_eq!(
            frames.push(reflection.as_bytes(), Some("synthetic-test-key"), &mut |_| {
                panic!("credential must not be emitted")
            }),
            Err("invalid_response"),
        );
    }
}
