//! Native remote file streaming proxy (loopback-only HTTP/1.1 `206 Partial Content`),
//! controlled 200 MiB LRU disk cache for QuickLook, and iOS native viewer triggers
//! (`AVPlayerViewController` + `QLPreviewController`).

use crate::lan_direct::{
    hex_decode_exact, is_private_lan_ipv4, lan_client_device_id, local_lan_ipv4s,
    LanDirectState, LanEncryptedClient, LanPreviewTarget,
};
use ring::digest::{digest, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Manager, State, WebviewWindow};

pub(crate) const INLINE_LIMIT: u64 = 20 * 1024 * 1024;
const MAX_CACHE_BYTES: u64 = 200 * 1024 * 1024;
// Start playback before waiting for a full range. Subsequent reads and QuickLook
// downloads use the full per-request limit supported by read_file_range.
const FIRST_MEDIA_BYTES: u64 = 64 * 1024;
const STREAM_CHUNK_BYTES: u64 = 1024 * 1024;
const STREAM_TOKEN_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const CACHE_SUBDIR: &str = "remote-file-preview";

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanStreamRequest {
    pub owner_id: String,
    pub connection_id: String,
    pub revision: u64,
    pub path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOpenResult {
    pub opened_native: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub name: String,
    pub mime_type: String,
    pub size: u64,
}

#[derive(Clone)]
struct StreamEntry {
    target_addr: SocketAddrV4,
    client_device_id: String,
    server_device_id: String,
    server_fingerprint: String,
    owner_id: String,
    connection_id: String,
    revision: u64,
    path: String,
    mime_type: String,
    size: u64,
    modified_ms: u64,
    expires_at: Instant,
    allow_loopback: bool,
}

#[derive(Default)]
pub struct NativeFileViewerState {
    inner: Mutex<Option<ProxyServer>>,
}

struct ProxyServer {
    port: u16,
    tokens: Arc<Mutex<HashMap<String, StreamEntry>>>,
}

fn random_token_hex() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "rng_failed".to_string())?;
    let mut out = String::with_capacity(48);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(out, "{b:02x}");
    }
    Ok(out)
}

fn encode_url_segment(name: &str) -> String {
    let mut out = String::with_capacity(name.len() * 2);
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | '\0' | ':') && !c.is_control())
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        "file".into()
    } else if trimmed.len() > 180 {
        let mut end = 180;
        while !trimmed.is_char_boundary(end) {
            end -= 1;
        }
        trimmed[..end].to_string()
    } else {
        trimmed.to_string()
    }
}

fn parse_byte_range(header: &str, total: u64) -> Result<Option<(u64, u64)>, ()> {
    let value = header.trim();
    let Some(spec) = value.strip_prefix("bytes=") else {
        return Err(());
    };
    if spec.contains(',') || total == 0 {
        return Err(());
    }
    let Some((start_s, end_s)) = spec.split_once('-') else {
        return Err(());
    };
    let start_s = start_s.trim();
    let end_s = end_s.trim();
    if start_s.is_empty() {
        // Suffix range: bytes=-N
        let suffix: u64 = end_s.parse().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        let start = total.saturating_sub(suffix);
        return Ok(Some((start, total - 1)));
    }
    let start: u64 = start_s.parse().map_err(|_| ())?;
    if start >= total {
        return Err(());
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        let parsed: u64 = end_s.parse().map_err(|_| ())?;
        if parsed < start {
            return Err(());
        }
        parsed.min(total - 1)
    };
    Ok(Some((start, end)))
}

fn handle_proxy_client(mut stream: TcpStream, tokens: Arc<Mutex<HashMap<String, StreamEntry>>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_nodelay(true);

    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut request_line = String::new();
    let Ok(n) = reader
        .by_ref()
        .take(MAX_HTTP_HEADER_BYTES as u64)
        .read_line(&mut request_line)
    else {
        return;
    };
    if n == 0 {
        return;
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");
    if method != "GET" && method != "HEAD" {
        let _ = write!(
            stream,
            "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return;
    }

    let mut range_header: Option<String> = None;
    let mut total_header_bytes = n;
    loop {
        let mut line = String::new();
        let Ok(read) = reader
            .by_ref()
            .take((MAX_HTTP_HEADER_BYTES.saturating_sub(total_header_bytes) + 1) as u64)
            .read_line(&mut line)
        else {
            return;
        };
        if read == 0 {
            break;
        }
        total_header_bytes += read;
        if total_header_bytes > MAX_HTTP_HEADER_BYTES {
            let _ = write!(
                stream,
                "HTTP/1.1 431 Request Header Fields Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            return;
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, val)) = trimmed.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range_header = Some(val.trim().to_string());
            }
        }
    }

    let token = path
        .strip_prefix("/stream/")
        .and_then(|rest| rest.split('/').next())
        .unwrap_or("");
    let entry = {
        let Ok(mut map) = tokens.lock() else {
            return;
        };
        let now = Instant::now();
        map.retain(|_, v| v.expires_at > now);
        map.get(token).cloned()
    };
    let Some(entry) = entry else {
        let _ = write!(
            stream,
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return;
    };

    let (status_line, start, end, content_range_hdr) = match range_header {
        Some(ref hdr) => match parse_byte_range(hdr, entry.size) {
            Ok(Some((s, e))) => (
                "HTTP/1.1 206 Partial Content",
                s,
                e,
                Some(format!("Content-Range: bytes {s}-{e}/{}\r\n", entry.size)),
            ),
            _ => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    entry.size
                );
                return;
            }
        },
        None => {
            if entry.size == 0 {
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\nContent-Length: 0\r\nCache-Control: private, no-store\r\nConnection: close\r\n\r\n",
                    entry.mime_type
                );
                return;
            }
            ("HTTP/1.1 200 OK", 0, entry.size - 1, None)
        }
    };
    let length = end - start + 1;
    let headers = format!(
        "{status_line}\r\nContent-Type: {}\r\nAccept-Ranges: bytes\r\n{}Content-Length: {length}\r\nCache-Control: private, no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        entry.mime_type,
        content_range_hdr.as_deref().unwrap_or("")
    );
    if stream.write_all(headers.as_bytes()).is_err() {
        return;
    }
    if method == "HEAD" {
        let _ = stream.flush();
        return;
    }

    let local_ips = local_lan_ipv4s();
    let mut client: Option<LanEncryptedClient> = None;
    let mut offset = start;
    while offset <= end {
        let limit = if offset == start {
            FIRST_MEDIA_BYTES
        } else {
            STREAM_CHUNK_BYTES
        };
        let want = limit.min(end - offset + 1);
        let mut attempt = 0u8;
        let chunk = loop {
            if client.is_none() {
                match LanEncryptedClient::connect(
                    entry.target_addr,
                    &entry.client_device_id,
                    &entry.server_device_id,
                    &entry.server_fingerprint,
                    &local_ips,
                    entry.allow_loopback,
                ) {
                    Ok(conn) => client = Some(conn),
                    Err(_) => return,
                }
            }
            match client.as_mut().unwrap().read_range(
                &entry.owner_id,
                &entry.connection_id,
                entry.revision,
                &entry.path,
                offset,
                want,
            ) {
                Ok((size, modified, data))
                    if size == entry.size && modified == entry.modified_ms && data.len() as u64 <= want =>
                {
                    break data;
                }
                Ok(_) => return, // Never splice two versions into one player timeline.
                Err(err) if attempt == 0 && matches!(err.as_str(), "lan_io_error" | "lan_eof") => {
                    attempt += 1;
                    client = None;
                }
                Err(_) => return,
            }
        };
        if chunk.is_empty() {
            break;
        }
        if stream.write_all(&chunk).is_err() {
            return;
        }
        offset += chunk.len() as u64;
    }
    let _ = stream.flush();
}

fn ensure_proxy_server(state: &NativeFileViewerState) -> Result<(u16, Arc<Mutex<HashMap<String, StreamEntry>>>), String> {
    let mut slot = state
        .inner
        .lock()
        .map_err(|_| "proxy_unavailable".to_string())?;
    if let Some(existing) = slot.as_ref() {
        return Ok((existing.port, existing.tokens.clone()));
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|_| "proxy_bind_failed".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "proxy_bind_failed".to_string())?
        .port();
    let tokens = Arc::new(Mutex::new(HashMap::new()));
    let thread_tokens = tokens.clone();
    thread::spawn(move || {
        for incoming in listener.incoming() {
            let Ok(stream) = incoming else {
                continue;
            };
            let tokens = thread_tokens.clone();
            thread::spawn(move || handle_proxy_client(stream, tokens));
        }
    });
    *slot = Some(ProxyServer {
        port,
        tokens: tokens.clone(),
    });
    Ok((port, tokens))
}

fn validate_target(target: &LanPreviewTarget, allow_loopback: bool) -> Result<SocketAddrV4, String> {
    let ip: Ipv4Addr = target
        .ip
        .parse()
        .map_err(|_| "lan_connect_failed".to_string())?;
    if (!is_private_lan_ipv4(ip) && !(allow_loopback && ip.is_loopback())) || target.port == 0 {
        return Err("lan_connect_failed".into());
    }
    if hex_decode_exact::<32>(&target.tls_fingerprint).is_none() {
        return Err("lan_handshake_failed".into());
    }
    if target.device_id.trim().is_empty() || target.device_id.len() > 128 {
        return Err("lan_handshake_failed".into());
    }
    Ok(SocketAddrV4::new(ip, target.port))
}

fn cache_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| "read_failed".to_string())?
        .join(CACHE_SUBDIR);
    fs::create_dir_all(&dir).map_err(|_| "read_failed".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

fn cache_key_hex(
    owner_id: &str,
    device_id: &str,
    connection_id: &str,
    revision: u64,
    path: &str,
    size: u64,
    modified_ms: u64,
) -> String {
    let raw = format!("{owner_id}\0{device_id}\0{connection_id}\0{revision}\0{path}\0{size}\0{modified_ms}");
    let sum = digest(&SHA256, raw.as_bytes());
    let mut out = String::with_capacity(24);
    for byte in &sum.as_ref()[..12] {
        use std::fmt::Write;
        let _ = write!(out, "{byte:02x}");
    }
    out
}

pub(crate) fn evict_lru_cache(dir: &Path, max_bytes: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    for entry in entries.flatten() {
        let entry_path = entry.path();
        if !entry_path.is_dir() {
            continue;
        }
        let Ok(children) = fs::read_dir(&entry_path) else {
            continue;
        };
        let mut dir_size = 0u64;
        let mut newest = SystemTime::UNIX_EPOCH;
        for child in children.flatten() {
            if let Ok(meta) = child.metadata() {
                if meta.is_file() {
                    dir_size = dir_size.saturating_add(meta.len());
                    if let Ok(mtime) = meta.modified() {
                        if mtime > newest {
                            newest = mtime;
                        }
                    }
                }
            }
        }
        total = total.saturating_add(dir_size);
        items.push((entry_path, dir_size, newest));
    }
    if total <= max_bytes {
        return;
    }
    items.sort_by_key(|(_, _, mtime)| *mtime);
    for (path, size, _) in items {
        if total <= max_bytes {
            break;
        }
        let _ = fs::remove_dir_all(&path);
        total = total.saturating_sub(size);
    }
}

fn download_to_cache(
    cache_dir: &Path,
    client: &mut LanEncryptedClient,
    server_device_id: &str,
    request: &LanStreamRequest,
    name: &str,
    size: u64,
    modified_ms: u64,
) -> Result<PathBuf, String> {
    if size > MAX_CACHE_BYTES {
        return Err("too_large".into());
    }
    let key = cache_key_hex(
        &request.owner_id,
        server_device_id,
        &request.connection_id,
        request.revision,
        &request.path,
        size,
        modified_ms,
    );
    let bucket = cache_dir.join(&key);
    let safe_name = sanitize_filename(name);
    let dest = bucket.join(&safe_name);
    if let Ok(meta) = fs::metadata(&dest) {
        if meta.is_file() && meta.len() == size {
            // This is a cache file, never the user's original. Eviction orders by this timestamp.
            if let Ok(file) = File::open(&dest) {
                let _ = file.set_modified(SystemTime::now());
            }
            return Ok(dest);
        }
    }
    fs::create_dir_all(&bucket).map_err(|_| "read_failed".to_string())?;
    // Concurrent opens may target the same version. Publish only complete private writes.
    let part = bucket.join(format!("{}.part", random_token_hex()?));
    {
        let mut out = File::create_new(&part).map_err(|_| "read_failed".to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = out.set_permissions(fs::Permissions::from_mode(0o600));
        }
        let mut offset = 0u64;
        while offset < size {
            let want = STREAM_CHUNK_BYTES.min(size - offset);
            let (total, modified, chunk) = client.read_range(
                &request.owner_id,
                &request.connection_id,
                request.revision,
                &request.path,
                offset,
                want,
            ).map_err(|err| {
                let _ = fs::remove_file(&part);
                err
            })?;
            if total != size || modified != modified_ms || chunk.len() as u64 > want {
                let _ = fs::remove_file(&part);
                return Err("conflict".into());
            }
            if chunk.is_empty() {
                let _ = fs::remove_file(&part);
                return Err("read_failed".into());
            }
            if out.write_all(&chunk).is_err() {
                let _ = fs::remove_file(&part);
                return Err("read_failed".into());
            }
            offset += chunk.len() as u64;
        }
        let _ = out.sync_all();
    }
    if fs::rename(&part, &dest).is_err() {
        let _ = fs::remove_file(&part);
        return Err("read_failed".into());
    }
    evict_lru_cache(cache_dir, MAX_CACHE_BYTES);
    Ok(dest)
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("main window required".into())
    }
}

#[cfg(target_os = "ios")]
async fn present_ios_avplayer(window: WebviewWindow, url: String) -> Result<bool, String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn yonder_ios_present_avplayer(webview: *mut c_void, url_utf8: *const c_char) -> bool;
    }
    let c_url = CString::new(url).map_err(|_| "invalid_url".to_string())?;
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .with_webview(move |webview| {
            let ok = unsafe { yonder_ios_present_avplayer(webview.inner(), c_url.as_ptr()) };
            let _ = tx.try_send(ok);
        })
        .map_err(|_| "viewer_unavailable".to_string())?;
    Ok(rx.recv().await == Some(true))
}

#[cfg(target_os = "ios")]
async fn present_ios_quicklook(
    window: WebviewWindow,
    file_path: String,
    title: String,
    temporary: Option<tempfile::TempPath>,
) -> Result<bool, String> {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn yonder_ios_present_quicklook(
            webview: *mut c_void,
            file_path_utf8: *const c_char,
            title_utf8: *const c_char,
            temporary: bool,
        ) -> bool;
    }
    let c_path = CString::new(file_path).map_err(|_| "path_invalid".to_string())?;
    let c_title = CString::new(title).map_err(|_| "path_invalid".to_string())?;
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .with_webview(move |webview| {
            let ok = unsafe {
                yonder_ios_present_quicklook(
                    webview.inner(), c_path.as_ptr(), c_title.as_ptr(), temporary.is_some(),
                )
            };
            if let Some(path) = temporary.filter(|_| ok) {
                // The presented controller now owns removal. Failed presentations
                // drop TempPath immediately, including if the WebView vanished.
                let _ = path.keep();
            }
            let _ = tx.try_send(ok);
        })
        .map_err(|_| "viewer_unavailable".to_string())?;
    Ok(rx.recv().await == Some(true))
}

#[tauri::command]
pub async fn native_open_remote_media(
    window: WebviewWindow,
    lan_state: State<'_, LanDirectState>,
    viewer_state: State<'_, NativeFileViewerState>,
    target: LanPreviewTarget,
    request: LanStreamRequest,
) -> Result<NativeOpenResult, String> {
    require_main(&window)?;
    let addr = validate_target(&target, false)?;
    let client_device_id = lan_client_device_id(&lan_state)?;
    let (port, tokens) = ensure_proxy_server(&viewer_state)?;

    let server_device_id = target.device_id.clone();
    let server_fingerprint = target.tls_fingerprint.clone();
    let req_clone = request.clone();
    let stat = tauri::async_runtime::spawn_blocking(move || {
        let local_ips = local_lan_ipv4s();
        let mut client = LanEncryptedClient::connect(
            addr,
            &client_device_id,
            &server_device_id,
            &server_fingerprint,
            &local_ips,
            false,
        )?;
        let st = client.stat(
            &req_clone.owner_id,
            &req_clone.connection_id,
            req_clone.revision,
            &req_clone.path,
        )?;
        Ok::<_, String>((client_device_id, st))
    })
    .await
    .map_err(|_| "lan_io_error".to_string())??;
    let (client_device_id, st) = stat;
    if st.kind != "file" {
        return Err("unsupported_file".into());
    }
    if st.size == 0 {
        return Ok(inline_reader(st));
    }
    let token = random_token_hex()?;
    let encoded_name = encode_url_segment(&st.name);
    {
        let mut map = tokens.lock().map_err(|_| "proxy_unavailable".to_string())?;
        map.insert(
            token.clone(),
            StreamEntry {
                target_addr: addr,
                client_device_id,
                server_device_id: target.device_id,
                server_fingerprint: target.tls_fingerprint,
                owner_id: request.owner_id,
                connection_id: request.connection_id,
                revision: request.revision,
                path: request.path,
                mime_type: st.mime_type.clone(),
                size: st.size,
                modified_ms: st.modified_ms,
                expires_at: Instant::now() + STREAM_TOKEN_TTL,
                allow_loopback: false,
            },
        );
    }
    let url = format!("http://127.0.0.1:{port}/stream/{token}/{encoded_name}");
    #[cfg(target_os = "ios")]
    let opened_native = present_ios_avplayer(window, url.clone()).await?;
    #[cfg(not(target_os = "ios"))]
    let opened_native = false;

    Ok(NativeOpenResult {
        opened_native,
        url: Some(url),
        name: st.name,
        mime_type: st.mime_type,
        size: st.size,
    })
}

fn inline_reader(st: crate::lan_direct::LanFileStat) -> NativeOpenResult {
    NativeOpenResult {
        opened_native: false,
        url: None,
        name: st.name,
        mime_type: st.mime_type,
        size: st.size,
    }
}

// Decide on the authorized stat before fetching a second copy into Quick Look's cache.
fn inline_before_quicklook(name: &str, size: u64) -> bool {
    size == 0
        || (size <= INLINE_LIMIT
            && name.rsplit_once('.').is_some_and(|(_, ext)| {
                matches!(ext.to_ascii_lowercase().as_str(), "xlsx" | "zip" | "jar")
            }))
}

#[test]
fn inline_reader_keeps_large_file_and_native_fallbacks() {
    let limit = INLINE_LIMIT;
    for name in ["table.XLSX", "archive.zip", "archive.jar"] {
        assert!(inline_before_quicklook(name, limit));
        assert!(!inline_before_quicklook(name, limit + 1));
    }
    assert!(inline_before_quicklook("empty.pdf", 0));
    assert!(!inline_before_quicklook("legacy.xls", 1));
}

#[tauri::command]
pub async fn native_open_remote_quicklook(
    app: AppHandle,
    window: WebviewWindow,
    lan_state: State<'_, LanDirectState>,
    target: LanPreviewTarget,
    request: LanStreamRequest,
) -> Result<NativeOpenResult, String> {
    require_main(&window)?;
    let addr = validate_target(&target, false)?;
    let client_device_id = lan_client_device_id(&lan_state)?;
    let cache_dir = cache_root(&app)?;

    let server_device_id = target.device_id.clone();
    let server_fingerprint = target.tls_fingerprint.clone();
    let (local_path, st) = tauri::async_runtime::spawn_blocking(move || {
        let local_ips = local_lan_ipv4s();
        let mut client = LanEncryptedClient::connect(
            addr,
            &client_device_id,
            &server_device_id,
            &server_fingerprint,
            &local_ips,
            false,
        )?;
        let st = client.stat(
            &request.owner_id,
            &request.connection_id,
            request.revision,
            &request.path,
        )?;
        if st.kind != "file" {
            return Err("unsupported_file".to_string());
        }
        if inline_before_quicklook(&st.name, st.size) {
            return Ok::<_, String>((None, st));
        }
        let path = download_to_cache(
            &cache_dir,
            &mut client,
            &server_device_id,
            &request,
            &st.name,
            st.size,
            st.modified_ms,
        )?;
        Ok::<_, String>((Some(path), st))
    })
    .await
    .map_err(|_| "lan_io_error".to_string())??;

    let Some(local_path) = local_path else {
        return Ok(inline_reader(st));
    };
    #[cfg(target_os = "ios")]
    let opened_native = present_ios_quicklook(
        window,
        local_path.to_string_lossy().into_owned(),
        st.name.clone(),
        None,
    )
    .await?;
    #[cfg(not(target_os = "ios"))]
    let opened_native = {
        let _ = local_path;
        false
    };

    Ok(NativeOpenResult {
        opened_native,
        url: None,
        name: st.name,
        mime_type: st.mime_type,
        size: st.size,
    })
}

#[tauri::command]
pub fn native_file_viewer_clear_cache(
    app: AppHandle,
    window: WebviewWindow,
    viewer_state: State<'_, NativeFileViewerState>,
) -> Result<(), String> {
    require_main(&window)?;
    #[cfg(target_os = "ios")]
    {
        extern "C" { fn yonder_ios_clear_verified_preview(); }
        let _ = app.run_on_main_thread(|| unsafe { yonder_ios_clear_verified_preview() });
    }
    if let Ok(slot) = viewer_state.inner.lock() {
        if let Some(proxy) = slot.as_ref() {
            if let Ok(mut map) = proxy.tokens.lock() {
                map.clear();
            }
        }
    }
    if let Ok(dir) = app.path().app_cache_dir() {
        let target = dir.join(CACHE_SUBDIR);
        if target.exists() {
            let _ = fs::remove_dir_all(&target);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_direct::{spawn_lan_server, LanDataRequest};
    use serde_json::json;
    use std::io::Read;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn byte_range_parser_handles_valid_and_invalid_specs() {
        assert_eq!(parse_byte_range("bytes=0-1", 100), Ok(Some((0, 1))));
        assert_eq!(parse_byte_range("bytes=10-", 100), Ok(Some((10, 99))));
        assert_eq!(parse_byte_range("bytes=-20", 100), Ok(Some((80, 99))));
        assert_eq!(parse_byte_range("bytes=90-500", 100), Ok(Some((90, 99))));
        assert_eq!(parse_byte_range("bytes=100-101", 100), Err(()));
        assert_eq!(parse_byte_range("bytes=50-10", 100), Err(()));
        assert_eq!(parse_byte_range("bytes=-0", 100), Err(()));
        assert_eq!(parse_byte_range("bytes=0-1, 2-3", 100), Err(()));
        assert_eq!(parse_byte_range("items=0-1", 100), Err(()));
    }

    #[test]
    fn loopback_range_proxy_streams_over_encrypted_lan_tunnel() {
        let payload_len = 5 * 1024 * 1024;
        let mut payload = vec![0u8; payload_len];
        for (i, b) in payload.iter_mut().enumerate() {
            *b = ((i * 13 + 7) & 0xff) as u8;
        }
        let payload_arc = Arc::new(payload);
        let fp = format!("{}", "ab".repeat(32));
        let stop = Arc::new(AtomicBool::new(false));
        let lan_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let lan_port = lan_listener.local_addr().unwrap().port();
        let srv_payload = payload_arc.clone();
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let server_ranges = ranges.clone();
        spawn_lan_server(
            lan_listener,
            "dev_mac".into(),
            fp.clone(),
            stop.clone(),
            true,
            Arc::new(move |req: &LanDataRequest| match req.op.as_str() {
                "file_stat" => Ok(json!({
                    "kind": "file",
                    "name": "demo.mp4",
                    "mimeType": "video/mp4",
                    "size": srv_payload.len(),
                    "modifiedMs": 1_700_000_000_000u64,
                })
                .to_string()
                .into_bytes()),
                "file_range" => {
                    let off = req.offset.unwrap_or(0) as usize;
                    let len = req.length.unwrap_or(0) as usize;
                    server_ranges.lock().unwrap().push((off, len));
                    let end = (off + len).min(srv_payload.len());
                    let slice = if off < srv_payload.len() {
                        &srv_payload[off..end]
                    } else {
                        &[]
                    };
                    let mut out = Vec::with_capacity(16 + slice.len());
                    out.extend_from_slice(&(srv_payload.len() as u64).to_be_bytes());
                    out.extend_from_slice(&1_700_000_000_000u64.to_be_bytes());
                    out.extend_from_slice(slice);
                    Ok(out)
                }
                _ => Err("not_found"),
            }),
        );

        let state = NativeFileViewerState::default();
        let (proxy_port, tokens) = ensure_proxy_server(&state).unwrap();
        tokens.lock().unwrap().insert(
            "tok_test".into(),
            StreamEntry {
                target_addr: SocketAddrV4::new(Ipv4Addr::LOCALHOST, lan_port),
                client_device_id: "dev_ios".into(),
                server_device_id: "dev_mac".into(),
                server_fingerprint: fp.clone(),
                owner_id: "usr_1".into(),
                connection_id: "con_1".into(),
                revision: 1,
                path: "demo.mp4".into(),
                mime_type: "video/mp4".into(),
                size: payload_arc.len() as u64,
                modified_ms: 1_700_000_000_000,
                expires_at: Instant::now() + Duration::from_secs(60),
                allow_loopback: true,
            },
        );

        let http_call = |req: &str| -> (String, Vec<u8>) {
            let started = Instant::now();
            let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, proxy_port)).unwrap();
            s.write_all(req.as_bytes()).unwrap();
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).unwrap();
            eprintln!("HTTP {} bytes {:?}", buf.len(), started.elapsed());
            let split = buf.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let head = String::from_utf8_lossy(&buf[..split]).into_owned();
            (head, buf[split + 4..].to_vec())
        };

        // HEAD returns size & Accept-Ranges: bytes
        let (head, body) = http_call("HEAD /stream/tok_test/demo.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 200 OK"));
        assert!(head.contains("Accept-Ranges: bytes"));
        assert!(head.contains(&format!("Content-Length: {}", payload_arc.len())));
        assert!(body.is_empty());

        // 206 bytes=0-1
        let (head, body) = http_call("GET /stream/tok_test/demo.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=0-1\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 206 Partial Content"));
        assert!(head.contains(&format!("Content-Range: bytes 0-1/{}", payload_arc.len())));
        assert_eq!(body, payload_arc[0..2]);

        // 206 spanning the short startup read and a subsequent read
        let (head, body) = http_call("GET /stream/tok_test/demo.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=1048576-2097151\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 206 Partial Content"));
        assert_eq!(body.len(), 1_048_576);
        assert_eq!(body, payload_arc[1_048_576..2_097_152]);

        assert_eq!(
            *ranges.lock().unwrap(),
            [(0, 2), (1_048_576, 65_536), (1_114_112, 983_040)]
        );

        // 416 invalid range
        let (head, _) = http_call("GET /stream/tok_test/demo.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=99999999-\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 416 Range Not Satisfiable"));

        // 404 unknown token
        let (head, _) = http_call("GET /stream/bad_tok/demo.mp4 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 404 Not Found"));

        let request = LanStreamRequest {
            owner_id: "usr_1".into(),
            connection_id: "con_1".into(),
            revision: 1,
            path: "demo.mp4".into(),
        };
        let root = std::env::temp_dir().join(format!("yonder-ql-test-{}", random_token_hex().unwrap()));
        // Reopening must revalidate metadata but skip body reads on cache hit.
        for expected_requests in [5, 0] {
            ranges.lock().unwrap().clear();
            let started = Instant::now();
            let mut client = LanEncryptedClient::connect(
                SocketAddrV4::new(Ipv4Addr::LOCALHOST, lan_port),
                "dev_ios",
                "dev_mac",
                &fp,
                &[],
                true,
            )
            .unwrap();
            let stat = client.stat("usr_1", "con_1", 1, "demo.mp4").unwrap();
            let stat_time = started.elapsed();
            let path = download_to_cache(
                &root, &mut client, "dev_mac", &request, &stat.name, stat.size, stat.modified_ms,
            )
            .unwrap();
            assert_eq!(ranges.lock().unwrap().len(), expected_requests);
            eprintln!("cache {:?} stat {:?}", started.elapsed(), stat_time);
            assert_eq!(fs::read(path).unwrap(), *payload_arc);
            if expected_requests == 0 {
                // The file version changed between stat and the first transfer.
                assert_eq!(
                    download_to_cache(
                        &root, &mut client, "dev_mac", &request, &stat.name, stat.size,
                        stat.modified_ms + 1,
                    ),
                    Err("conflict".into())
                );
            }
        }
        fs::remove_dir_all(&root).unwrap();
        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn lru_eviction_removes_oldest_buckets_first() {
        let base = std::env::temp_dir().join(format!("yonder-ql-lru-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let b1 = base.join("a");
        let b2 = base.join("b");
        fs::create_dir_all(&b1).unwrap();
        fs::write(b1.join("old.pdf"), vec![1u8; 40_000]).unwrap();
        thread::sleep(Duration::from_millis(50));
        fs::create_dir_all(&b2).unwrap();
        fs::write(b2.join("new.pdf"), vec![2u8; 40_000]).unwrap();

        evict_lru_cache(&base, 50_000);
        assert!(!b1.exists(), "oldest cache bucket should be evicted");
        assert!(b2.exists(), "newest cache bucket should remain");
        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(any(target_os = "ios", all(test, target_os = "macos")))]
fn verified_preview(body: &[u8]) -> Result<(String, tempfile::TempPath), &'static str> {
    // One binary IPC envelope. Never accept a URL, an existing path or an output directory.
    let split = body.iter().take(1024).position(|b| *b == b'\n').ok_or("path_invalid")?;
    let (name, sha): (String, String) =
        serde_json::from_slice(&body[..split]).map_err(|_| "path_invalid")?;
    let bytes = &body[split + 1..];
    if bytes.len() as u64 > INLINE_LIMIT {
        return Err("too_large");
    }
    if name != sanitize_filename(&name) {
        return Err("path_invalid");
    }
    let (_, ext) = name.rsplit_once('.').ok_or("unsupported_file")?;
    let suffix = ext.to_ascii_lowercase();
    let valid = match suffix.as_str() {
        "mp4" | "m4v" | "mov" => matches!(bytes.get(4..8), Some(b"ftyp" | b"moov" | b"mdat" | b"wide")),
        "xlsx" | "pptx" | "key" | "pages" | "numbers" => bytes.starts_with(b"PK\x03\x04"),
        "xls" | "ppt" => bytes.starts_with(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"),
        _ => false,
    };
    if !valid {
        return Err("unsupported_file");
    }
    if hex_decode_exact::<32>(&sha).as_ref().map(|hash| &hash[..]) != Some(digest(&SHA256, bytes).as_ref()) {
        return Err("hash_mismatch");
    }
    let mut file = tempfile::Builder::new()
        .prefix("yonder-preview-")
        .suffix(&format!(".{suffix}"))
        .tempfile()
        .map_err(|_| "read_failed")?;
    file.write_all(bytes).map_err(|_| "read_failed")?;
    Ok((name, file.into_temp_path()))
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn native_open_verified_preview(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<bool, String> {
    require_main(&window)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("path_invalid".into());
    };
    let (name, file) = verified_preview(bytes)?;
    present_ios_quicklook(window, file.to_string_lossy().into_owned(), name, Some(file)).await
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn preview_bridge_binds_file_name_format_digest_and_lifetime() {
    let payload = b"PK\x03\x04bytes";
    let sha = digest(&SHA256, payload).as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>();
    let packet = |name: &str| [format!("[\"{name}\",\"{sha}\"]\n").as_bytes(), payload].concat();
    let (name, file) = verified_preview(&packet("sheet.xlsx")).unwrap();
    assert_eq!(name, "sheet.xlsx");
    let path = file.to_path_buf();
    assert_eq!(fs::read(&path).unwrap(), payload);
    drop(file);
    assert!(!path.exists());
    assert_eq!(verified_preview(&packet("../sheet.xlsx")).unwrap_err(), "path_invalid");
    assert_eq!(verified_preview(&packet("run.app")).unwrap_err(), "unsupported_file");
    assert_eq!(verified_preview(&packet("deck.ppt")).unwrap_err(), "unsupported_file");
    assert_eq!(verified_preview(&packet("video.mp4")).unwrap_err(), "unsupported_file");
    let video = b"\x00\x00\x00\x18ftypisom";
    let hash = digest(&SHA256, video).as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>();
    let video_packet = [format!("[\"video.mp4\",\"{hash}\"]\n").as_bytes(), video].concat();
    let (_, temp) = verified_preview(&video_packet).unwrap();
    assert_eq!(fs::read(&temp).unwrap(), video);
    let mut bad = packet("deck.pptx");
    bad.push(0);
    assert_eq!(verified_preview(&bad).unwrap_err(), "hash_mismatch");
    bad.resize(21 * 1024 * 1024, 0);
    assert_eq!(verified_preview(&bad).unwrap_err(), "too_large");
}
