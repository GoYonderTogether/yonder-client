use super::*;
use serde_json::{json, Value};
use std::{os::unix::fs::symlink, time::Duration};

#[test]
fn same_user_socket_uses_mcp_and_releases_its_path_for_restart() {
    tauri::async_runtime::block_on(async {
        let uid = unsafe { libc::geteuid() };
        let root = tempfile::tempdir_in("/tmp").unwrap();
        let directory = root.path().join("mcp");
        let (socket, listener) = SocketPath::bind_in(&directory, uid).unwrap();
        assert_eq!(fs::metadata(&directory).unwrap().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&socket.path).unwrap().mode() & 0o777, 0o600);
        assert!(SocketPath::bind_in(&directory, uid).is_err());
        let path = socket.path.clone();
        let server = tauri::async_runtime::spawn(serve(listener, uid, |tool| async move {
            ToolOutcome::Success {
                result: match tool {
                    Tool::DiagnosticsAccess(_) => json!({ "enabled": true }),
                    Tool::ListBots(_) => json!({ "items": [{ "botId": "fixture" }] }),
                    _ => panic!("unexpected MCP tool"),
                },
            }
        }));
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .unix_socket(path.clone())
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let post = || {
            client
                .post("http://localhost/mcp")
                .header("content-type", "application/json")
                .body(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#)
        };
        let response = post().send().await.unwrap();
        let response: Value = serde_json::from_str(&response.text().await.unwrap()).unwrap();
        assert_eq!(response["result"]["tools"][0]["name"], "list_bots");
        assert_eq!(response["result"]["tools"][3]["name"], "device_diagnostics");
        let bots = client
            .post("http://localhost/mcp")
            .header("content-type", "application/json")
            .body(r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_bots"}}"#)
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        let bots: Value = serde_json::from_str(&bots).unwrap();
        assert_eq!(
            bots["result"]["structuredContent"]["items"][0]["botId"],
            "fixture"
        );
        assert_eq!(
            post()
                .header("origin", "http://localhost")
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::FORBIDDEN
        );
        assert_eq!(
            post()
                .header("host", "example.invalid")
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::FORBIDDEN
        );

        server.abort();
        let _ = server.await;
        drop(socket);
        assert!(!path.exists());
        assert!(post().send().await.is_err());
        // A process that exits before its cleanup leaves a filesystem entry behind.
        drop(std::os::unix::net::UnixListener::bind(&path).unwrap());
        let (_replacement, listener) = SocketPath::bind_in(&directory, uid).unwrap();
        let other_user =
            tauri::async_runtime::spawn(serve(listener, uid.wrapping_add(1), |_| async {
                panic!("wrong UID reached MCP dispatcher")
            }));
        assert!(post().send().await.is_err());
        other_user.abort();
    });
}

#[test]
fn socket_binding_rejects_symlink_paths_and_public_directories() {
    let uid = unsafe { libc::geteuid() };
    let root = tempfile::tempdir_in("/tmp").unwrap();
    let directory = root.path().join("public");
    fs::create_dir(&directory).unwrap();
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o755)).unwrap();
    let link = root.path().join("link");
    symlink(&directory, &link).unwrap();
    assert!(SocketPath::bind_in(&link, uid).is_err());
    assert!(SocketPath::bind_in(&directory, uid).is_err());
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).unwrap();
    let target = root.path().join("unrelated");
    fs::write(&target, b"keep").unwrap();
    symlink(&target, directory.join("desktop.sock")).unwrap();
    assert!(SocketPath::bind_in(&directory, uid).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"keep");
}

#[test]
#[ignore = "requires the workspace CLI and an unused macOS Yonder MCP path"]
fn workspace_cli_discovers_native_tools_after_restart() {
    let cli = std::env::var_os("YONDER_MCP_FIXTURE_CLI").expect("path to yonder-device-mcp");
    let uid = unsafe { libc::geteuid() };
    let endpoint = PathBuf::from(format!("/tmp/yonder-mcp-{uid}/desktop.sock"));
    assert_eq!(
        fs::symlink_metadata(&endpoint).unwrap_err().kind(),
        io::ErrorKind::NotFound,
        "run the fixture only while the real socket is absent"
    );
    tauri::async_runtime::block_on(async {
        for enabled in [true, false, true] {
            let (socket, listener, uid) = SocketPath::bind().unwrap();
            let server =
                tauri::async_runtime::spawn(serve(listener, uid, move |tool| async move {
                    let result = match tool {
                        Tool::DiagnosticsAccess(_) => json!({ "enabled": enabled }),
                        Tool::ListBots(_) => json!({ "items": [{"botId": "fixture"}] }),
                        _ => panic!("unexpected MCP tool"),
                    };
                    ToolOutcome::Success { result }
                }));
            let run = |arguments: &'static [&'static str]| {
                let cli = cli.clone();
                tokio::task::spawn_blocking(move || {
                    std::process::Command::new(cli)
                        .args(arguments)
                        .output()
                        .unwrap()
                })
            };
            let discovery = run(&["list"]).await.unwrap();
            assert!(discovery.status.success(), "{:?}", discovery);
            let discovery: Value = serde_json::from_slice(&discovery.stdout).unwrap();
            let tools = discovery["tools"].as_array().unwrap();
            assert!(tools.iter().any(|tool| tool["name"] == "list_bots"));
            assert_eq!(
                tools
                    .iter()
                    .any(|tool| tool["name"] == "device_diagnostics"),
                enabled
            );
            let bots = run(&["call", "list_bots"]).await.unwrap();
            assert!(bots.status.success(), "{:?}", bots);
            let bots: Value = serde_json::from_slice(&bots.stdout).unwrap();
            assert_eq!(bots["structuredContent"]["items"][0]["botId"], "fixture");
            server.abort();
            let _ = server.await;
            drop(socket);
            assert!(!endpoint.exists());
            assert!(!run(&["list"]).await.unwrap().status.success());
        }
    });
}
