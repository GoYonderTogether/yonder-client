//! Compiled only into the isolated native target. The webview receives a short-lived
//! grant, never the administrator session. No caller-provided URL, headers or redirects.
use reqwest::{
    blocking::Client,
    header::{HeaderMap, COOKIE, ORIGIN, SET_COOKIE},
    redirect::Policy,
    Url,
};
use serde_json::{json, Value};
use std::{
    io::Read,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{Manager, WebviewWindow};

type Result<T> = std::result::Result<T, &'static str>;
const UNAVAILABLE: &str = "unavailable";
const ID: &str = env!("INTERNAL_APP_ID");
const API: &str = env!("INTERNAL_API_ORIGIN");
const COOKIE_NAME: &str = "__Host-yonder_test";
static SERIAL: Mutex<()> = Mutex::new(());

fn token(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn local(url: &Url) -> bool {
    url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            (url.scheme(), url.host_str()),
            ("tauri", Some("localhost")) | ("https" | "http", Some("tauri.localhost"))
        )
}

#[cfg(not(target_os = "android"))]
mod session {
    use super::*;
    pub struct Store(keyring::Entry);
    impl Store {
        pub fn open(window: &WebviewWindow) -> Result<Self> {
            if window.app_handle().config().identifier != ID {
                return Err(UNAVAILABLE);
            }
            keyring::Entry::new(ID, "internal-admin-session")
                .map(Self)
                .map_err(|_| UNAVAILABLE)
        }
        pub fn read(&self) -> Result<Option<String>> {
            match self.0.get_password() {
                Ok(value) if token(&value) => Ok(Some(value)),
                Err(keyring::Error::NoEntry) => Ok(None),
                _ => Err(UNAVAILABLE),
            }
        }
        pub fn save(&self, value: &str) -> Result<()> {
            self.0.set_password(value).map_err(|_| UNAVAILABLE)
        }
        pub fn clear(&self) -> Result<()> {
            match self.0.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                _ => Err(UNAVAILABLE),
            }
        }
    }
}

#[cfg(target_os = "android")]
mod session {
    use super::*;
    use std::{
        fs,
        io::{ErrorKind, Write},
        os::unix::fs::{MetadataExt, OpenOptionsExt},
        path::PathBuf,
    };
    pub struct Store(PathBuf);
    impl Store {
        pub fn open(window: &WebviewWindow) -> Result<Self> {
            // The Tauri JNI namespace stays constant. Require the actual Android application
            // ID in both the running process and Android's private per-package data root.
            let process = fs::read("/proc/self/cmdline").map_err(|_| UNAVAILABLE)?;
            let root = window.path().data_dir().map_err(|_| UNAVAILABLE)?;
            if process.split(|b| *b == 0).next() != Some(ID.as_bytes())
                || root.file_name().and_then(|n| n.to_str()) != Some(ID)
                || !root.starts_with("/data")
            {
                return Err(UNAVAILABLE);
            }
            let dir = root.join("no_backup");
            fs::create_dir_all(&dir).map_err(|_| UNAVAILABLE)?;
            if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                return Err(UNAVAILABLE);
            }
            Ok(Self(dir.join("internal-admin-session")))
        }
        pub fn read(&self) -> Result<Option<String>> {
            match self.0.symlink_metadata() {
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                Ok(m)
                    if m.is_file() && m.len() == 64 && m.mode() & 0o077 == 0 && m.nlink() == 1 =>
                {
                    let text = fs::read_to_string(&self.0).map_err(|_| UNAVAILABLE)?;
                    token(&text).then_some(Some(text)).ok_or(UNAVAILABLE)
                }
                _ => Err(UNAVAILABLE),
            }
        }
        pub fn save(&self, value: &str) -> Result<()> {
            let temp = self.0.with_extension("new");
            let _ = fs::remove_file(&temp);
            let mut f = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&temp)
                .map_err(|_| UNAVAILABLE)?;
            f.write_all(value.as_bytes())
                .and_then(|_| f.sync_all())
                .and_then(|_| fs::rename(&temp, &self.0))
                .map_err(|_| UNAVAILABLE)
        }
        pub fn clear(&self) -> Result<()> {
            match fs::remove_file(&self.0) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
                _ => Err(UNAVAILABLE),
            }
        }
    }
}

fn login_cookie(headers: &HeaderMap) -> Result<String> {
    let mut cookies = headers
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .filter_map(|v| v.strip_prefix(COOKIE_NAME)?.strip_prefix('='));
    let mut fields = cookies.next().ok_or(UNAVAILABLE)?.split(';').map(str::trim);
    let value = fields.next().ok_or(UNAVAILABLE)?;
    let attrs: Vec<_> = fields.map(str::to_ascii_lowercase).collect();
    if cookies.next().is_some()
        || !token(value)
        || !["path=/", "secure", "httponly", "samesite=strict"]
            .iter()
            .all(|key| attrs.iter().any(|v| v == key))
        || attrs.iter().any(|v| v.starts_with("domain="))
    {
        return Err(UNAVAILABLE);
    }
    Ok(value.to_owned())
}

fn state(mut value: Value, secret: &str) -> Result<Value> {
    let map = value.as_object_mut().ok_or(UNAVAILABLE)?;
    let grant = map
        .get("nativeGrant")
        .and_then(Value::as_str)
        .ok_or(UNAVAILABLE)?;
    if !token(grant)
        || grant == secret
        || !map.get("generation").is_some_and(Value::is_string)
        || !map
            .get("target")
            .is_some_and(|v| v.is_null() || v.is_string())
    {
        return Err(UNAVAILABLE);
    }
    map.retain(|key, _| {
        matches!(
            key.as_str(),
            "generation" | "target" | "task" | "invite" | "code" | "nativeGrant"
        )
    });
    if let Some(task) = map.get_mut("task").and_then(Value::as_object_mut) {
        task.retain(|key, _| matches!(key.as_str(), "id" | "background" | "action" | "expected"));
    }
    map.insert("nativeOrigin".into(), json!(API));
    if value.to_string().contains(secret) {
        return Err(UNAVAILABLE);
    }
    Ok(value)
}

fn body(
    action: &str,
    password: Option<String>,
    generation: Option<String>,
) -> Result<Option<Value>> {
    match (action, password, generation) {
        ("state", None, None) => Ok(None),
        ("logout", None, None) => Ok(Some(json!({}))),
        ("login", Some(text), None) if !text.is_empty() && text.len() <= 1024 => {
            Ok(Some(json!({"password":text})))
        }
        ("reset", None, Some(id))
            if id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') =>
        {
            Ok(Some(json!({"generation":id})))
        }
        _ => Err(UNAVAILABLE),
    }
}

fn client() -> Result<&'static Client> {
    static CLIENT: OnceLock<Option<Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let builder = Client::builder()
                .https_only(true)
                .redirect(Policy::none())
                .no_proxy()
                .timeout(Duration::from_secs(8));
            // This shell does not load the Android platform-verifier JNI extension.
            #[cfg(target_os = "android")]
            let builder = {
                let roots = rustls::RootCertStore::from_iter(
                    webpki_roots::TLS_SERVER_ROOTS.iter().cloned(),
                );
                builder.tls_backend_preconfigured(
                    rustls::ClientConfig::builder()
                        .with_root_certificates(roots)
                        .with_no_client_auth(),
                )
            };
            builder.build().ok()
        })
        .as_ref()
        .ok_or(UNAVAILABLE)
}

fn execute(
    window: WebviewWindow,
    action: String,
    password: Option<String>,
    generation: Option<String>,
) -> Result<Value> {
    let _guard = SERIAL.lock().map_err(|_| UNAVAILABLE)?;
    if window.label() != "main" || !local(&window.url().map_err(|_| UNAVAILABLE)?) {
        return Err(UNAVAILABLE);
    }
    let payload = body(&action, password, generation)?;
    let store = session::Store::open(&window).map_err(|_| "storage")?;
    let previous = store.read().map_err(|_| "storage")?;
    if action == "logout" {
        store.clear().map_err(|_| "storage")?;
    }
    if previous.is_none() && action != "login" {
        return Ok(Value::Null);
    }
    let client = client()?;
    let url = format!("{API}/__test/{action}");
    let mut request = match payload {
        None => client.get(url),
        Some(body) => client
            .post(url)
            .header("content-type", "application/json")
            .body(body.to_string()),
    }
    .header(ORIGIN, API)
    .header("X-Yonder-Native", ID);
    if let Some(value) = &previous {
        request = request.header(COOKIE, format!("{COOKIE_NAME}={value}"));
    }
    // A failed connection happens before sending the password. Never replay
    // a submitted login, reset or logout after a timeout or response error.
    let retry = request.try_clone();
    let response = match request.send() {
        Err(error) if error.is_connect() && !error.is_timeout() => {
            retry.ok_or("connection")?.send()
        }
        result => result,
    }
    .map_err(|_| "connection")?;
    match response.status().as_u16() {
        401 => {
            store.clear().map_err(|_| "storage")?;
            return Ok(Value::Null);
        }
        409 if action == "reset" => return Err("conflict"),
        429 => return Err("rate_limit"),
        403 => return Err("access_denied"),
        500..=599 => return Err("gateway"),
        200 => (),
        _ => return Err(UNAVAILABLE),
    }
    let secret = if action == "login" {
        Some(login_cookie(response.headers()).map_err(|_| "invalid_response")?)
    } else {
        previous
    };
    let mut bytes = Vec::new();
    response
        .take(16385)
        .read_to_end(&mut bytes)
        .map_err(|_| "connection")?;
    if bytes.len() > 16384 {
        return Err(UNAVAILABLE);
    }
    let result: Value = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
    if action == "logout" {
        return (result == json!({"ok":true}))
            .then_some(result)
            .ok_or(UNAVAILABLE);
    }
    let value = secret.ok_or(UNAVAILABLE)?;
    let output = state(result, &value).map_err(|_| "invalid_response")?;
    if action == "login" {
        store.save(&value).map_err(|_| "storage")?;
    }
    Ok(output)
}

#[tauri::command]
pub async fn internal_admin(
    window: WebviewWindow,
    action: String,
    password: Option<String>,
    generation: Option<String>,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || execute(window, action, password, generation))
        .await
        .map_err(|_| UNAVAILABLE)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scope_and_actions() {
        for good in [
            "tauri://localhost/sign-in",
            "https://tauri.localhost/",
            "http://tauri.localhost/",
        ] {
            assert!(local(&Url::parse(good).unwrap()));
        }
        for bad in [
            "https://tauri.localhost.example",
            "http://tauri.localhost:1420",
            "https://x@tauri.localhost",
            "https://localhost/",
        ] {
            assert!(!local(&Url::parse(bad).unwrap()));
        }
        assert!(body("../v1", None, None).is_err());
        assert!(body("state", Some("x".into()), None).is_err());
        assert!(body("reset", None, None).is_err());
        assert!(body("logout", None, None).is_ok());
    }
    #[test]
    fn allow_only_the_grant() {
        let key = "a".repeat(64);
        let mut headers = HeaderMap::new();
        let cookie = format!("{COOKIE_NAME}={key}; Path=/; HttpOnly; Secure; SameSite=Strict");
        headers.append(SET_COOKIE, cookie.replace("; Secure", "").parse().unwrap());
        assert!(login_cookie(&headers).is_err());
        headers.insert(SET_COOKIE, cookie.parse().unwrap());
        assert_eq!(login_cookie(&headers).unwrap(), key);
        headers.append(SET_COOKIE, cookie.parse().unwrap());
        assert!(login_cookie(&headers).is_err());
        let input = json!({"generation":"g","target":null,"nativeGrant":"b".repeat(64),"cookie":key,
          "task":{"id":"1","extra":key}});
        let result = state(input, &key).unwrap();
        assert_eq!(result["nativeOrigin"], API);
        assert!(!result.to_string().contains(&key));
        assert!(state(
            json!({"nativeGrant":key,"generation":"g","target":null}),
            &key
        )
        .is_err());
    }
}

// Native update requests use the saved session directly, never a webview argument.
#[cfg(desktop)]
pub(crate) fn update_cookie(window: &WebviewWindow) -> Result<String> {
    let _guard = SERIAL.lock().map_err(|_| UNAVAILABLE)?;
    if window.label() != "main"
        || window.app_handle().config().identifier != ID
        || !local(&window.url().map_err(|_| UNAVAILABLE)?)
    {
        return Err(UNAVAILABLE);
    }
    let secret = session::Store::open(window)?.read()?.ok_or(UNAVAILABLE)?;
    Ok(format!("{COOKIE_NAME}={secret}"))
}
