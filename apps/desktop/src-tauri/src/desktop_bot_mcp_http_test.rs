use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

#[test]
fn streamable_http_enforces_the_local_boundary_and_accepts_mcp_calls() {
    tauri::async_runtime::block_on(async {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let url = format!("http://{address}/mcp");
        let calls = Arc::new(AtomicUsize::new(0));
        let count = calls.clone();
        let server =
            tauri::async_runtime::spawn(serve(listener, "fixture-token".into(), move |tool| {
                count.fetch_add(1, Ordering::SeqCst);
                async move {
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
            json!({ "tools": {} })
        );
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
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 3);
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
        server.abort();
        let _ = server.await;
        assert!(client.get(&url).send().await.is_err());
        TcpListener::bind(address).await.unwrap();
    });
}
