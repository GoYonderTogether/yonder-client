use super::*;
use crate::device_model_sse::SseFrames;

#[test]
fn cleartext_is_loopback_only_and_https_may_reach_a_public_provider() {
    assert_eq!(local_base("http://localhost:11434/v1").unwrap().as_str(), "http://127.0.0.1:11434/v1/");
    assert!(local_base("http://[::1]:1234/v1/").is_ok());
    // A public provider the device calls itself: https, a name, path at most /v1.
    assert_eq!(local_base("https://www.rightapi.ai/v1").unwrap().as_str(), "https://www.rightapi.ai/v1/");
    assert_eq!(local_base("https://cf.api.fan").unwrap().as_str(), "https://cf.api.fan/v1/");
    for input in ["https://localhost/v1", "http://example.invalid", "http://192.168.0.1",
        "http://localhost.evil.invalid", "http://localhost:1234/admin", "http://127.0.0.1/v1?key=a",
        "http://user:pass@localhost/v1", "http://[::ffff:127.0.0.1]/", "file:///etc/passwd",
        // Public https still refuses private, metadata and IP-literal hosts, and deeper paths.
        "https://10.0.0.1/v1", "https://127.0.0.1/v1", "https://169.254.169.254/v1",
        "https://192.168.1.1/v1", "https://metadata.google.internal/v1", "https://intranet/v1",
        "https://www.rightapi.ai/v1/chat/completions", "https://www.rightapi.ai/v1?x=1"]
    { assert!(local_base(input).is_err(), "{input}"); }
}

#[test]
fn approved_openai_requests_only() {
    let good = serde_json::json!({"model":"local/model:1","messages":[{"role":"user","content":"sample"}],
        "stream":true,"max_tokens":8192,"stream_options":{"include_usage":true}});
    assert!(check_openai_body(&good).is_ok());
    for key in ["url", "headers"] {
        let mut bad = good.clone();
        bad[key] = serde_json::json!("untrusted");
        assert!(check_openai_body(&bad).is_err());
    }
    let mut media = good.clone();
    media["messages"][0]["content"] = serde_json::json!([{"type":"image_url"}]);
    assert!(check_openai_body(&media).is_err());
    let mut large = good;
    large["max_tokens"] = serde_json::json!(10_000_001);
    assert!(check_openai_body(&large).is_err());
}

#[test]
fn frames_are_bounded_and_split_chunks_wait_for_a_complete_event() {
    let mut parser = SseFrames::new(Wire::OpenAi);
    let mut frames = Vec::new();
    let mut emit = |frame| { frames.push(frame); Ok(()) };
    assert!(!parser.push(b"data: {\"choices\":[]}", None, &mut emit).unwrap());
    assert!(parser.push(b"\r\n\r\ndata: [DONE]\n\n", None, &mut emit).unwrap());
    assert_eq!(frames, vec!["data: {\"choices\":[]}\n\n"]);
    assert!(SseFrames::new(Wire::OpenAi).push(&vec![b'a'; 64 * 1024 + 5], None, &mut |_| Ok(())).is_err());
    assert!(SseFrames::new(Wire::OpenAi).push(b"data: not-json\n\n", None, &mut |_| Ok(())).is_err());
}

fn synthetic_upstream(response: &'static str, protocol: Protocol, expected_key: Option<&'static str>) -> (Url, std::thread::JoinHandle<String>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = local_base(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let worker = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut stream = BufReader::new(stream);
        let mut first = String::new();
        stream.read_line(&mut first).unwrap();
        let mut content_length = 0;
        let mut authorization_seen = false;
        let mut anthropic_version_seen = false;
        loop {
            let mut line = String::new();
            stream.read_line(&mut line).unwrap();
            if line.trim().is_empty() { break; }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("content-length") {
                    content_length = value.trim().parse().unwrap();
                }
                if name.eq_ignore_ascii_case("authorization") {
                    assert!(matches!(protocol, Protocol::OpenaiChat | Protocol::OpenaiResponses) && !authorization_seen);
                    assert_eq!(value.trim().strip_prefix("Bearer "), expected_key);
                    authorization_seen = true;
                } else if name.eq_ignore_ascii_case("x-api-key") {
                    assert!(protocol == Protocol::AnthropicMessages && !authorization_seen);
                    assert_eq!(Some(value.trim()), expected_key);
                    authorization_seen = true;
                } else if name.eq_ignore_ascii_case("anthropic-version") {
                    assert_eq!(value.trim(), "2023-06-01");
                    anthropic_version_seen = true;
                }
            }
        }
        assert_eq!(authorization_seen, expected_key.is_some());
        assert_eq!(anthropic_version_seen, protocol == Protocol::AnthropicMessages);
        let mut body = vec![0; content_length];
        std::io::Read::read_exact(&mut stream, &mut body).unwrap();
        stream.get_mut().write_all(response.as_bytes()).unwrap();
        first
    });
    (base, worker)
}

#[test]
fn read_idle_renews_on_progress_and_expires_on_a_stalled_body() {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (done, stop) = std::sync::mpsc::channel();
    let server = std::thread::spawn(move || {
        let mut socket = BufReader::new(listener.accept().unwrap().0);
        socket.get_mut().set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert_ne!(socket.read_line(&mut headers).unwrap(), 0);
        }
        let socket = socket.get_mut();
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n").unwrap();
        for _ in 0..5 {
            std::thread::sleep(Duration::from_millis(250));
            socket.write_all(b"a").unwrap();
        }
        let _ = stop.recv_timeout(Duration::from_secs(5));
    });
    tauri::async_runtime::block_on(async {
        let mut response = client(Duration::from_secs(1)).unwrap().get(url).send().await.unwrap();
        let mut received = 0;
        while received < 5 { received += response.chunk().await.unwrap().unwrap().len(); }
        assert_eq!(stream_error(response.chunk().await.unwrap_err()), "idle");
    });
    done.send(()).unwrap();
    server.join().unwrap();
}

#[test]
fn real_http_on_isolated_loopback_uses_only_the_expected_routes() {
    const FIXTURE_KEY: &str = "synthetic-test-key";
    let (base, worker) = synthetic_upstream(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"data\":[{\"id\":\"my-local-model\"}]}",
        Protocol::OpenaiChat,
        Some(FIXTURE_KEY),
    );
    let models = tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::OpenaiChat, Some(FIXTURE_KEY), &BTreeMap::new())).unwrap();
    assert_eq!(models.as_slice(), ["my-local-model"]);
    assert_eq!(worker.join().unwrap(), "GET /v1/models HTTP/1.1\r\n");

    let (base, worker) = synthetic_upstream(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: {\"choices\":[]}\n\ndata: [DONE]\n\n",
        Protocol::OpenaiChat,
        Some(FIXTURE_KEY),
    );
    let mut data = vec![];
    let body = serde_json::json!({"model":"my-local-model","messages":[{"role":"user","content":"sample"}],
        "stream":true,"max_tokens":128});
    tauri::async_runtime::block_on(chat(base, Duration::from_secs(3), Protocol::OpenaiChat, Some(FIXTURE_KEY), &BTreeMap::new(), body, |frame| {
        data.push(frame);
        Ok(())
    })).unwrap();
    assert_eq!(data.as_slice(), ["data: {\"choices\":[]}\n\n"]);
    assert_eq!(worker.join().unwrap(), "POST /v1/chat/completions HTTP/1.1\r\n");
}

#[test]
fn no_key_does_not_send_an_authorization_header() {
    let (base, worker) = synthetic_upstream(
        concat!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n", r#"{"data":[]}"#),
        Protocol::OpenaiChat,
        None,
    );
    let models = tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::OpenaiChat, None, &BTreeMap::new())).unwrap();
    assert!(models.is_empty());
    assert_eq!(worker.join().unwrap(), "GET /v1/models HTTP/1.1\r\n");
}

#[test]
fn relay_reports_only_verified_error_conditions() {
    for (reply, expected) in [
        ("HTTP/1.1 429 Busy\r\nConnection: close\r\n\r\n", "rate_limited"),
        ("HTTP/1.1 429 Busy\r\nConnection: close\r\n\r\n{\"error\":{\"code\":\"insufficient_quota\"}}", "insufficient_quota"),
        ("HTTP/1.1 402 Payment\r\nConnection: close\r\n\r\n{\"error\":{\"type\":\"quota_exhausted\"}}", "quota_exhausted"),
        ("HTTP/1.1 402 Payment\r\nConnection: close\r\n\r\nprivate account details", "upstream_rejected"),
        ("HTTP/1.1 500 Error\r\nConnection: close\r\n\r\n", "upstream_rejected"),
        ("HTTP/1.1 504 Timeout\r\nConnection: close\r\n\r\n", "timeout"),
    ] {
        let (base, worker) = synthetic_upstream(reply, Protocol::OpenaiChat, None);
        let result = tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::OpenaiChat, None, &BTreeMap::new()));
        assert_eq!(result, Err(expected));
        worker.join().unwrap();
    }
}

#[test]
fn redirects_are_refused_instead_of_followed() {
    const FIXTURE_KEY: &str = "synthetic-test-key";
    let (base, worker) = synthetic_upstream(
        "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9/v1/models\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        Protocol::OpenaiChat,
        Some(FIXTURE_KEY),
    );
    assert_eq!(tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::OpenaiChat, Some(FIXTURE_KEY), &BTreeMap::new())), Err("upstream_rejected"));
    assert_eq!(worker.join().unwrap(), "GET /v1/models HTTP/1.1\r\n");
}


#[test]
fn validates_fixed_bearer_and_rejects_direct_reflection() {
    assert!(validate_key("synthetic-test-key").is_ok());
    for invalid in ["", "stand-in\r\nredacted", "not a bearer token"] {
        assert!(validate_key(invalid).is_err());
    }
    let mut frames = SseFrames::new(Wire::OpenAi);
    let reflection = concat!(r#"data: {"choices":[{"delta":{"content":"Bearer synthetic-test-\u006bey"}}]}"#, "\n\n");
    assert_eq!(
        frames.push(reflection.as_bytes(), Some("synthetic-test-key"), &mut |_| {
            panic!("credential must not be emitted")
        }),
        Err("invalid_response"),
    );
}

#[test]
fn native_anthropic_uses_exact_routes_and_credential_scheme() {
    const KEY: &str = "synthetic-test-key";
    let (base, worker) = synthetic_upstream(
        concat!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n",
            r#"{"data":[{"id":"local-claude"}]}"#),
        Protocol::AnthropicMessages, Some(KEY),
    );
    let models = tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::AnthropicMessages, Some(KEY), &BTreeMap::new())).unwrap();
    assert_eq!(models.as_slice(), ["local-claude"]);
    assert_eq!(worker.join().unwrap(), "GET /v1/models HTTP/1.1\r\n");

    let (base, worker) = synthetic_upstream(
        concat!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
            "event: ping\ndata: {\"type\":\"ping\"}\n\n", "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"),
        Protocol::AnthropicMessages, Some(KEY),
    );
    let body = serde_json::json!({"model":"local-claude","system":"","max_tokens":32,"stream":true,
        "messages":[{"role":"user","content":[{"type":"text","text":"sample"}]}]});
    let mut seen = Vec::new();
    tauri::async_runtime::block_on(chat(base, Duration::from_secs(3), Protocol::AnthropicMessages, Some(KEY), &BTreeMap::new(), body.clone(), |frame| {
        seen.push(frame);
        Ok(())
    })).unwrap();
    assert_eq!(seen.as_slice(), ["event: ping\ndata: {\"type\":\"ping\"}\n\n"]);
    assert_eq!(worker.join().unwrap(), "POST /v1/messages HTTP/1.1\r\n");
    let mut bad = body;
    bad["messages"][0]["content"][0] = serde_json::json!({"type":"image","source":{"type":"url","url":"https://origin.invalid"}});
    assert_eq!(check_anthropic_body(&bad), Err("upstream_rejected"));
}


#[test]
fn responses_preserves_typed_tools_and_requires_native_completion() {
    let body=serde_json::json!({
        "model":"approved","stream":true,"store":false,"instructions":"Answer",
        "input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"Hi"}]},
            {"type":"function_call","name":"lookup","arguments":"{}","call_id":"call"},
            {"type":"function_call_output","call_id":"call","output":"ok"}],
        "tools":[{"type":"function","name":"lookup","parameters":{"type":"object"}}],
        "reasoning":{"effort":"low"}
    });
    assert!(check_openai_body(&body).is_err());
    for (field,value) in [("store",serde_json::json!(true)),("stream",serde_json::json!(false)),
        ("url",serde_json::json!("https://example.invalid")),("headers",serde_json::json!({})),
        ("input",serde_json::json!([{"type":"item_reference","id":"stored"}])),
        ("tools",serde_json::json!([{"type":"web_search"}]))] {
        let mut bad=body.clone();
        bad[field]=value;
        assert!(check_responses_body(&bad).is_err());
    }
    let (base,worker)=synthetic_upstream(concat!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
        "event: response.output_item.added\ndata: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\"}}\n\n",
        "data: {\"type\":\"response.function_call_arguments.delta\",\"delta\":\"{}\"}\n\n",
        "data: {\"type\":\"response.completed\"}\n\n"), Protocol::OpenaiResponses,None);
    let mut frames=vec![];
    tauri::async_runtime::block_on(chat(base,Duration::from_secs(3),Protocol::OpenaiResponses,None,&BTreeMap::new(),body,|value|{
        frames.push(value);Ok(())
    })).unwrap();
    assert_eq!(worker.join().unwrap(),"POST /v1/responses HTTP/1.1\r\n");
    assert_eq!(frames.len(),3);
    assert!(frames[1].contains("function_call_arguments.delta"));
    assert!(frames[2].contains("response.completed"));
}

#[test]
fn custom_headers_are_validated_and_sent_on_discover_and_chat() {
    use std::io::{BufRead, BufReader, Write};
    let mut good = BTreeMap::new();
    good.insert("X-Realm".to_string(), "intl".to_string());
    assert!(validate_headers(&good).is_ok());

    for bad_name in ["Authorization", "authorization", "Host", "Content-Type", "x-api-key", "Bad Header", ""] {
        let mut bad = BTreeMap::new();
        bad.insert(bad_name.to_string(), "value".to_string());
        assert!(validate_headers(&bad).is_err(), "expected reject for {bad_name}");
    }
    let mut bad_val = BTreeMap::new();
    bad_val.insert("X-Realm".to_string(), "intl\r\nInjected: 1".to_string());
    assert!(validate_headers(&bad_val).is_err());

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = local_base(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let worker = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut stream = BufReader::new(stream);
        let mut seen_realm = None;
        loop {
            let mut line = String::new();
            stream.read_line(&mut line).unwrap();
            if line.trim().is_empty() { break; }
            if let Some((name, value)) = line.split_once(':') {
                if name.eq_ignore_ascii_case("x-realm") {
                    seen_realm = Some(value.trim().to_string());
                }
            }
        }
        stream.get_mut().write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"data\":[]}").unwrap();
        seen_realm
    });
    let models = tauri::async_runtime::block_on(discover(base, Duration::from_secs(3), Protocol::OpenaiChat, None, &good)).unwrap();
    assert!(models.is_empty());
    assert_eq!(worker.join().unwrap().as_deref(), Some("intl"));
}

#[test]
fn inference_limits_are_utf8_bytes_on_all_four_protocols() {
    use serde_json::json;
    let cases: [(Value, &str, fn(&Value) -> Result<(), Error>); 4] = [
        (json!({"model":"m","messages":[{"role":"user","content":""}],"stream":true,"max_tokens":32}), "/messages/0/content", check_openai_body),
        (json!({"model":"m","input":[{"role":"user","content":""}],"stream":true,"store":false}), "/input/0/content", check_responses_body),
        (json!({"model":"m","messages":[{"role":"user","content":[{"type":"text","text":""}]}],"system":"","stream":true,"max_tokens":32}), "/messages/0/content/0/text", check_anthropic_body),
        (json!({"model":"m","contents":[{"parts":[{"text":""}]}]}), "/contents/0/parts/0/text", check_gemini_body),
    ];
    for (mut body, pointer, validate) in cases {
        let overhead = serde_json::to_vec(&body).unwrap().len();
        for bytes in [262_144, 262_145, 1_048_576, 1_048_577, 16_777_216, 16_777_217] {
            let room = bytes - overhead;
            *body.pointer_mut(pointer).unwrap() = json!("文".repeat(room / 3) + &"x".repeat(room % 3));
            assert_eq!(serde_json::to_vec(&body).unwrap().len(), bytes);
            assert_eq!(validate(&body).is_ok(), bytes <= 16_777_216, "{pointer} at {bytes}");
        }
    }
}
