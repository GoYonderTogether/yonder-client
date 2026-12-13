use super::*;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

#[test]
fn streamable_http_enforces_the_local_boundary_and_accepts_mcp_calls() {
    tauri::async_runtime::block_on(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let url = format!("http://{address}/mcp");
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let diagnostics = Arc::new(AtomicBool::new(false));
        let enabled = diagnostics.clone();
        let server =
            tauri::async_runtime::spawn(serve(listener, "fixture-token".into(), move |tool| {
                let enabled = enabled.load(Ordering::SeqCst);
                if !matches!(&tool, Tool::DiagnosticsAccess(_)) {
                    count.fetch_add(1, Ordering::SeqCst);
                }
                async move {
                    if matches!(&tool, Tool::DiagnosticsAccess(_)) {
                        return ToolOutcome::Success {
                            result: json!({ "enabled": enabled }),
                        };
                    }
                    if matches!(&tool, Tool::DeviceDiagnostics(_)) {
                        return ToolOutcome::Success {
                            result: json!({ "appVersion": "1.0" }),
                        };
                    }
                    if let Tool::DeviceConnectorCalendarProbe(input) = &tool {
                        assert_eq!(input.device_id, "dev_00000000000000000000000001");
                        assert!(input.connection_id.is_none());
                        return ToolOutcome::Success {
                            result: json!({ "count": 1, "more": false }),
                        };
                    }
                    let Tool::SendMessage(input) = tool else {
                        panic!("unexpected tool")
                    };
                    assert_eq!(input.bot_id, "@examplebot");
                    ToolOutcome::Success {
                        result: json!({ "messageId": "msg_x", "status": "sent" }),
                    }
                }
            }));
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let init = json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": { "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } }
        });
        let post = |body: Value| {
            client
                .post(&url)
                .header("accept", "application/json, text/event-stream")
                .header(CONTENT_TYPE, "application/json")
                .body(body.to_string())
        };
        let authorized = |body| post(body).bearer_auth("fixture-token");
        assert_eq!(
            post(init.clone()).send().await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            authorized(init.clone())
                .header(ORIGIN, "https://invalid.example")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN,
        );
        assert_eq!(
            authorized(init.clone())
                .header(HOST, "other.example")
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN,
        );
        let get = client
            .get(&url)
            .bearer_auth("fixture-token")
            .send()
            .await
            .unwrap();
        assert_eq!(get.status(), StatusCode::METHOD_NOT_ALLOWED);
        let initialize = authorized(init).send().await.unwrap();
        assert_eq!(initialize.status(), StatusCode::OK);
        let initialized: Value = serde_json::from_str(&initialize.text().await.unwrap()).unwrap();
        assert_eq!(initialized["result"]["protocolVersion"], "2025-11-25");
        assert_eq!(
            initialized["result"]["capabilities"],
            json!({ "tools": {}, "resources": {} })
        );
        // The guide is in `instructions`, so a client that reads only that still gets it.
        assert!(initialized["result"]["instructions"]
            .as_str()
            .unwrap()
            .contains("dispatch_subtask"));
        let notification =
            authorized(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
                .send()
                .await
                .unwrap();
        assert_eq!(notification.status(), StatusCode::ACCEPTED);
        assert_eq!(notification.text().await.unwrap(), "");
        let list = authorized(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .header("mcp-protocol-version", "2025-11-25")
            .send()
            .await
            .unwrap();
        let list: Value = serde_json::from_str(&list.text().await.unwrap()).unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 12);
        assert!(tools.iter().any(|tool| tool["name"] == "list_models"));
        assert!(tools.iter().all(|tool| tool["name"] != "update_model_notes"));
        assert!(matches!(
            serde_json::from_value::<Tool>(json!({"name": "list_models", "arguments":{"noteMode":"full"}})),
            Ok(Tool::ListModels(_))
        ));
        let obsolete = authorized(json!({
            "jsonrpc": "2.0", "id": "obsolete", "method": "tools/call",
            "params": { "name": "update_model_notes", "arguments": {
                "items": [{"targetKind":"model", "id":"mdl_00000000000000000000000001", "mode":"clear"}]
            } }
        }))
        .send()
        .await
        .unwrap();
        let obsolete: Value = serde_json::from_str(&obsolete.text().await.unwrap()).unwrap();
        assert_eq!(obsolete["error"]["code"], -32602);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        assert_eq!(list["result"]["tools"][0]["name"], "get_guide");
        let mut call = json!({
            "jsonrpc": "2.0", "id": "call", "method": "tools/call",
            "params": {
                "name": "send_message", "arguments": { "botId": "@examplebot", "message": "hi", "conversationId": "cnv_group" }
            }
        });
        let refused = authorized(call.clone()).send().await.unwrap();
        let refused: Value = serde_json::from_str(&refused.text().await.unwrap()).unwrap();
        assert_eq!(refused["error"]["code"], -32602);
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        call["params"]["arguments"]
            .as_object_mut()
            .unwrap()
            .remove("conversationId");
        let accepted = authorized(call).send().await.unwrap();
        let accepted: Value = serde_json::from_str(&accepted.text().await.unwrap()).unwrap();
        assert_eq!(
            accepted["result"]["structuredContent"]["messageId"],
            "msg_x"
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        // `resources/read` and the `get_guide` tool return the same guide, served in Rust.
        let resource = authorized(json!({
            "jsonrpc": "2.0", "id": "res", "method": "resources/read",
            "params": { "uri": "yonder://guide" }
        }))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
        let resource: Value = serde_json::from_str(&resource).unwrap();
        let via_resource = resource["result"]["contents"][0]["text"].as_str().unwrap();
        let guide = authorized(json!({
            "jsonrpc": "2.0", "id": "guide", "method": "tools/call",
            "params": { "name": "get_guide", "arguments": {} }
        }))
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
        let guide: Value = serde_json::from_str(&guide).unwrap();
        assert_eq!(guide["result"]["structuredContent"]["guide"], via_resource);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        diagnostics.store(true, Ordering::SeqCst);
        let list = authorized(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        let list: Value = serde_json::from_str(&list).unwrap();
        assert_eq!(list["result"]["tools"][12]["name"], "device_diagnostics");
        assert_eq!(list["result"]["tools"][13]["name"], "device_connector_calendar_probe");
        let diagnostic = |arguments: Value| {
            authorized(json!({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": { "name": "device_diagnostics", "arguments": arguments }
            }))
        };
        let refused =
            diagnostic(json!({ "action": "status", "deviceId": "dev_00000000000000000000000001", "url": "http://bad" }))
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap();
        let refused: Value = serde_json::from_str(&refused).unwrap();
        assert_eq!(refused["error"]["code"], -32602);
        let accepted =
            diagnostic(json!({ "action": "status", "deviceId": "dev_00000000000000000000000001" }))
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap();
        let accepted: Value = serde_json::from_str(&accepted).unwrap();
        assert_eq!(accepted["result"]["structuredContent"]["appVersion"], "1.0");
        let mut probe = json!({
            "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {
                "name": "device_connector_calendar_probe",
                "arguments": {
                    "deviceId": "dev_00000000000000000000000001",
                    "from": "2026-12-03",
                    "to": "2026-12-04",
                    "operation": "apple_calendar_create"
                }
            }
        });
        let refused = authorized(probe.clone()).send().await.unwrap();
        let refused: Value = serde_json::from_str(&refused.text().await.unwrap()).unwrap();
        assert_eq!(refused["error"]["code"], -32602);
        probe["params"]["arguments"].as_object_mut().unwrap().remove("operation");
        let accepted = authorized(probe).send().await.unwrap();
        let accepted: Value = serde_json::from_str(&accepted.text().await.unwrap()).unwrap();
        assert_eq!(accepted["result"]["structuredContent"], json!({ "count": 1, "more": false }));
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        server.abort();
        let _ = server.await;
        assert!(client.get(&url).send().await.is_err());
        TcpListener::bind(address).await.unwrap();
    });
}
