use crate::{
    chatgpt_oauth::{client, JWKS},
    chatgpt_provider::race,
    chatgpt_provider_http::{CLIENT_VERSION, MODELS},
    chatgpt_provider_store::{Error, Provider, ProviderState, Storage},
    device_model::{Context, DeviceModelState},
};
use tauri::{AppHandle, State, WebviewWindow};

// Accept only an explicit local HTTP listener. Never parse credentials, paths or DNS names.
pub(crate) fn validate(address: &str) -> Result<(), Error> {
    let port = address
        .strip_prefix("http://127.0.0.1:")
        .or_else(|| address.strip_prefix("http://localhost:"))
        .ok_or("invalid_proxy")?;
    if port.len() > 5
        || !port.bytes().all(|byte| byte.is_ascii_digit())
        || port.parse::<u16>().unwrap_or(0) == 0
    {
        return Err("invalid_proxy");
    }
    Ok(())
}

#[tauri::command]
pub async fn chatgpt_provider_proxy_read(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    context: Context,
) -> Result<Option<String>, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    device.in_scope(&context, generation, || {
        Ok(store.read()?.and_then(|provider| provider.proxy))
    })
}

#[tauri::command]
pub async fn chatgpt_provider_proxy_save(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    proxy: Option<String>,
) -> Result<(), Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    if let Some(address) = &proxy {
        validate(address)?;
    }
    let _authorization = state
        .authorization
        .try_lock()
        .map_err(|_| "provider_busy")?;
    let _mutation = state.mutations.lock().await;
    let store = Storage::new(&app, &context)?;
    let _disk = store.lock()?;
    device.in_scope(&context, generation, || {
        match Provider::with_proxy(store.read()?, proxy)? {
            Some(provider) => store.write(&provider),
            None => store.remove(),
        }
    })
}

#[tauri::command]
pub async fn chatgpt_provider_proxy_test(
    window: WebviewWindow,
    device: State<'_, DeviceModelState>,
    context: Context,
    proxy: Option<String>,
) -> Result<(), Error> {
    let (_, mut logout) = device.watch_scope(&window, &context)?;
    race(logout.changed(), probe(proxy.as_deref()))
        .await
        .ok_or("device_unavailable")?
}

// Probe the same TLS hosts as login and inference. No token or workspace header is sent.
async fn probe(proxy: Option<&str>) -> Result<(), Error> {
    let client = client(proxy)?;
    let failure = if proxy.is_some() {
        "proxy_unavailable"
    } else {
        "network_error"
    };
    let keys = client.get(JWKS).send().await.map_err(|_| failure)?;
    if !keys.status().is_success() {
        return Err("network_error");
    }
    let catalog = client
        .get(format!("{MODELS}?client_version={CLIENT_VERSION}"))
        .send()
        .await
        .map_err(|_| failure)?;
    // An unauthenticated request normally receives HTTP 401. A redirect or challenge is not success.
    if catalog.status().is_success() || catalog.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Ok(());
    }
    Err("network_error")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_http_listeners_are_accepted() {
        for address in ["http://127.0.0.1:1", "http://localhost:65535"] {
            assert!(validate(address).is_ok());
        }
        for address in [
            "",
            "http://localhost",
            "http://localhost:0",
            "http://localhost:65536",
            "http://localhost:+3128",
            "http://localhost:80@remote",
            "http://127.0.0.1:80/",
            "http://localhost:80?key=x",
            "http://localhost:80\n",
            "http://localhost.example:80",
            "https://127.0.0.1:8080",
            "http://user:pass@localhost:8080",
            "http://192.168.1.1:80",
        ] {
            assert_eq!(validate(address), Err("invalid_proxy"));
        }
    }

    #[test]
    fn explicit_proxy_receives_connect_without_credentials_and_failure_stops_here() {
        use crate::chatgpt_provider_http::{self as http, Session};
        use std::time::Duration;
        use tokio::{
            io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
            net::TcpListener,
        };
        tauri::async_runtime::block_on(async {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = format!("http://{}", listener.local_addr().unwrap());
            let server = tokio::spawn(async move {
                for host in [
                    "auth.openai.com",
                    "chatgpt.com",
                    "chatgpt.com",
                    "chatgpt.com",
                    "chatgpt.com",
                ] {
                    let (socket, _) = listener.accept().await.unwrap();
                    let mut reader = BufReader::new(socket);
                    let mut request = String::new();
                    while !request.ends_with("\r\n\r\n") {
                        assert_ne!(reader.read_line(&mut request).await.unwrap(), 0);
                    }
                    assert!(request.starts_with(&format!("CONNECT {host}:443 HTTP/1.1")));
                    assert!(!request.to_ascii_lowercase().contains("authorization"));
                    assert!(!request.contains("synthetic"));
                    reader
                        .get_mut()
                        .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                        .await
                        .unwrap();
                }
            });
            assert_eq!(probe(Some(&address)).await, Err("proxy_unavailable"));
            let session = Session {
                client: client(Some(&address)).unwrap(),
                token: "synthetic-token".into(),
                workspace: Some("synthetic-workspace".into()),
            };
            assert!(http::models(&session).await.is_err());
            assert!(http::quota(&session).await.is_err());
            assert!(http::stream(&session, "test", ["test"], None, |_| Ok(()))
                .await
                .is_err());
            let body = serde_json::json!({"model":"test","input":[]});
            assert!(http::response_frames(&session, body, |_| Ok(()))
                .await
                .is_err());
            tokio::time::timeout(Duration::from_secs(3), server)
                .await
                .unwrap()
                .unwrap();
        });
    }

    #[test]
    #[ignore = "requires a running local proxy and external connectivity, no credentials"]
    fn live_proxy_probe() {
        let proxy = std::env::var("YONDER_CHATGPT_TEST_PROXY").unwrap();
        tauri::async_runtime::block_on(probe(Some(&proxy))).unwrap();
    }
}
