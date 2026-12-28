use super::*;

// Run only with an explicitly provisioned automation account. No local login files,
// keychain entries, response text, credentials or raw upstream error bodies are used as logs.
#[test]
#[ignore = "requires an injected Codex automation subscription and spends its quota"]
fn codex_live_astra() {
    let required = |key| {
        std::env::var(key)
            .ok()
            .filter(|s| !s.trim().is_empty())
            .expect("missing injected Codex test credentials")
    };
    let token = required("YONDER_CODEX_ACCESS_TOKEN");
    let account = required("YONDER_CODEX_ACCOUNT_ID");
    let proxy = std::env::var("YONDER_CHATGPT_TEST_PROXY").ok();
    let session = Session {
        client: crate::chatgpt_oauth::client(proxy.as_deref()).expect("transport"),
        token: token.clone(),
        workspace: Some(account),
    };
    tauri::async_runtime::block_on(async {
        eprintln!("stage=catalog");
        let available = models(&session).await.expect("catalog");
        let selected = available
            .iter()
            .find(|entry| entry.id == ASTRA)
            .expect("Astra not listed");
        let effort = "high";
        assert!(selected
            .efforts
            .iter()
            .flatten()
            .any(|level| level == effort));
        let input = json!([{"role":"user","content":"Reply with exactly: OK"}]);
        eprintln!("stage=trial requested_model={ASTRA} requested_effort={effort}");
        let mut text = String::new();
        stream(&session, ASTRA, &input, Some(effort), |delta| {
            text.push_str(delta);
            Ok(())
        })
        .await
        .expect("trial stream");
        verified_text(text, &token).expect("trial output");
        let body = json!({
            "model":ASTRA, "stream":true, "store":false,
            "reasoning":{"effort":effort},
            "instructions":"Answer briefly.",
            "input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"Reply with exactly: OK"}]}],
            "tools":[{"type":"function","name":"test_tool","description":"Do not call this tool.","parameters":{"type":"object","properties":{}}}]
        });
        eprintln!("stage=relay requested_model={ASTRA} requested_effort={effort}");
        crate::device_model_http::check_responses_body(&body).expect("relay validation");
        let mut text = String::new();
        let mut confirmed = false;
        response_frames(&session, body, |frame| {
            let event: Value = serde_json::from_str(&frame[6..]).map_err(|_| "invalid_response")?;
            if event["type"] == "response.completed" {
                let model = event
                    .pointer("/response/model")
                    .and_then(Value::as_str)
                    .filter(|model| matches_astra(model))
                    .ok_or("unconfirmed_model")?;
                let reported = match event
                    .pointer("/response/reasoning/effort")
                    .and_then(Value::as_str)
                {
                    Some("high") => "high",
                    Some(_) => "different",
                    None => "unreported",
                };
                eprintln!("stage=completed model={model} effort={reported}");
                confirmed = reported != "different";
            }
            response_event(&event, &mut |delta| {
                text.push_str(delta);
                Ok(())
            })
        })
        .await
        .expect("relay stream");
        verified_text(text, &token).expect("relay output");
        assert!(confirmed, "unconfirmed relay");
    });
}
