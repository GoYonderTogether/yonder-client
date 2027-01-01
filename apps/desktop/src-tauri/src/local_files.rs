use crate::local_files_operations;
use crate::local_files_store::{Capabilities, Context, Grant, LocalFilesState};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{ipc::Response, AppHandle, Manager, WebviewWindow};

#[path = "local_files_preview.rs"]
pub(crate) mod preview;

#[cfg(target_os = "macos")]
#[path = "local_files_quicklook.rs"]
pub(crate) mod quicklook;

#[cfg(target_os = "macos")]
pub(crate) fn sync_browser_host(app: &AppHandle) {
    use sha2::{Digest, Sha256};
    let host = app.state::<crate::browser_host::BrowserHost>();
    let state = app.state::<LocalFilesState>();
    let Ok(store) = state.lock() else {
        host.stop();
        return;
    };
    // The browser service belongs to one active grant. Never pick between owners.
    let mut eligible = store.grants.iter().filter(|grant| {
        grant.connector_id == "computer-control"
            && grant.scope == "device"
            && grant.capabilities.browser
            && store.allowed.contains(&grant.connection_id)
            && store.context.as_ref().is_some_and(|ctx| grant.matches(ctx))
    });
    let key = eligible.next().filter(|_| eligible.next().is_none()).map(|g| {
        let identity = json!([g.owner_id, g.device_id, g.connection_id, g.revision]);
        let digest = format!("{:x}", Sha256::digest(identity.to_string().as_bytes()));
        digest[..32].to_owned()
    });
    host.reconcile(key);
}

enum CommandReply {
    Json(Value),
    Bytes(Vec<u8>),
}

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("permission_denied".into())
    }
}

pub(crate) fn grant_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|p| p.join("local-file-grants.json"))
        .map_err(|_| "read_failed".into())
}

#[cfg(any(target_os = "macos", windows))]
fn browser_grants_changed(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    { quicklook::grants_changed(app); sync_browser_host(app); }
    crate::task_browser::grants_changed(app);
}

/// The grant file touches the disk (`read`, `create_dir_all`, `sync_all`, `rename`), so every
/// command that reaches it runs its work off the IPC thread. `spawn_blocking` keeps a slow disk
/// from stalling the webview's message loop; the label check stays on the IPC thread because it is
/// free and must fail before any work starts.
async fn off_thread<T, F>(work: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "read_failed".to_string())?
}

#[tauri::command]
pub async fn local_files_activate(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
) -> Result<(), String> {
    main_window(&window)?;
    off_thread(move || {
        let file = grant_file(&app)?;
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
        let result = store.activate(&file, context);
        drop(store);
        #[cfg(any(target_os = "macos", windows))]
        browser_grants_changed(&app);
        result
    })
    .await
}

#[tauri::command]
pub async fn local_files_reset(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    main_window(&window)?;
    off_thread(move || {
        let file = grant_file(&app)?;
        let result = app.state::<LocalFilesState>()
            .lock()
            .map_err(|_| "read_failed".to_string())?
            .end_session(&file);
        #[cfg(any(target_os = "macos", windows))]
        browser_grants_changed(&app);
        result
    })
    .await
}

#[path = "local_files_picker.rs"]
mod picker;

#[tauri::command]
pub async fn local_files_authorize(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    config: Value,
) -> Result<(), String> {
    main_window(&window)?;
    let id = config["id"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 128)
        .ok_or("permission_denied")?
        .to_owned();
    let connector = config["connectorId"]
        .as_str()
        .filter(|v| matches!(*v, "local-files" | "computer-control"))
        .ok_or("permission_denied")?
        .to_owned();
    let scope = config["scope"]
        .as_str()
        .filter(|v| matches!(*v, "folder" | "device"))
        .ok_or("permission_denied")?
        .to_owned();
    let revision = config["revision"]
        .as_u64()
        .filter(|v| *v > 0)
        .ok_or("permission_denied")?;
    let caps: Capabilities =
        serde_json::from_value(config["capabilities"].clone()).map_err(|_| "permission_denied")?;
    // `terminal` and `browser` are their own capabilities on `computer-control` and never arrive
    // through another connector's file tools (TOOLS-V3 §4, specs/connectors/browser.md §2). Anything
    // else asking for them is refused, because no other connector has a shell or a browser window and
    // a grant must not name a capability nothing implements.
    if (caps.terminal || caps.browser) && connector != "computer-control" {
        return Err("permission_denied".into());
    }
    // Desktop control is likewise its own capability on `computer-control`, never carried by another
    // connector (desktop control design §5).
    if caps.desktop && connector != "computer-control" {
        return Err("permission_denied".into());
    }
    if connector == "local-files" && caps.file_tools {
        return Err("permission_denied".into());
    }
    let picked = if config["selectFolder"] == true {
        if scope != "folder" || connector != "local-files" || caps.file_tools || caps.terminal || caps.desktop || caps.browser {
            return Err("permission_denied".into());
        }
        let request = config["requestId"].as_str().unwrap_or(&id);
        Some(picker::choose(&app, &window, &context, request, &id).await?)
    } else {
        None
    };
    off_thread(move || {
        let file = grant_file(&app)?;
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
        // The account, device or session can switch, and a revoke can land, between the request
        // and this write, so the context is checked again against the store itself.
        store.require(&context)?;
        let root = if let Some(selection) = picked {
            selection.validate()?
        } else { store
            .grants
            .iter()
            .find(|g| g.connection_id == id && g.matches(&context))
            .map(|g| g.root.clone())
            .unwrap_or_default() };
        if scope == "folder" && (!root.is_dir() || connector != "local-files") {
            return Err("permission_denied".into());
        }
        store.authorize(&file, Grant {
            owner_id: context.owner_id,
            device_id: context.device_id,
            connection_id: id,
            root,
            connector_id: connector,
            scope,
            capabilities: caps,
            revision,
        })?;
        drop(store);
        #[cfg(any(target_os = "macos", windows))]
        browser_grants_changed(&app);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn local_files_cancel(
    app: AppHandle,
    window: WebviewWindow,
    command_id: String,
) -> Result<(), String> {
    main_window(&window)?;
    off_thread(move || {
        if let Some((_, flag)) = app
            .state::<LocalFilesState>()
            .lock()
            .map_err(|_| "read_failed".to_string())?
            .running
            .get(&command_id)
        {
            flag.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn local_files_revoke(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
) -> Result<(), String> {
    main_window(&window)?;
    off_thread(move || {
        let file = grant_file(&app)?;
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
        store.require(&context)?;
        store.cancel_connection(Some(&connection_id));
        store.allowed.remove(&connection_id);
        store
            .grants
            .retain(|g| !(g.matches(&context) && g.connection_id == connection_id));
        if !store.grants.iter().any(|g| g.connection_id == connection_id) {
            store.browser_profiles.retain(|(key, _), _| key != &connection_id);
        }
        let result = store.persist(&file);
        drop(store);
        #[cfg(any(target_os = "macos", windows))]
        browser_grants_changed(&app);
        result
    })
    .await
}

#[tauri::command]
pub async fn local_files_ready(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connections: Vec<Value>,
) -> Result<Vec<Value>, String> {
    main_window(&window)?;
    off_thread(move || {
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
        store.require(&context)?;
        let ready: Vec<Value> = store
            .grants
            .iter()
            .filter(|g| {
                g.matches(&context)
                    && (g.scope == "device" || g.root.is_dir())
                    && connections.iter().any(|c| {
                        c["id"] == g.connection_id && c["revision"].as_u64() == Some(g.revision)
                    })
            })
            .map(|g| {
                #[allow(unused_mut)]
                let mut ready = json!({"id":g.connection_id,"revision":g.revision,"toolsVersion":local_files_operations::TOOLS_VERSION});
                #[cfg(any(target_os = "macos", windows))]
                if g.capabilities.browser {
                    ready["browserFeatures"] = json!(["provider_selection"]);
                }
                #[cfg(any(target_os = "macos", windows))]
                if g.capabilities.desktop {
                    ready["desktopPermissions"] = crate::desktop_command::permissions();
                }
                ready
            })
            .collect();
        let allowed = ready
            .iter()
            .filter_map(|c| c["id"].as_str().map(str::to_owned))
            .collect::<std::collections::HashSet<_>>();
        store.apply_ready(allowed, &connections);
        drop(store);
        #[cfg(any(target_os = "macos", windows))]
        browser_grants_changed(&app);
        Ok(ready)
    })
    .await
}

#[tauri::command]
pub async fn local_files_execute(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    command: Value,
) -> Result<Response, String> {
    main_window(&window)?;
    let id = command["id"].as_str().ok_or("path_invalid")?.to_owned();
    let connection_id = command["connectionId"]
        .as_str()
        .ok_or("path_invalid")?
        .to_owned();
    let operation = command["operation"]
        .as_str()
        .ok_or("path_invalid")?
        .to_owned();
    let path = command["path"].as_str().ok_or("path_invalid")?.to_owned();
    let expires = command["expiresAtMs"].as_u64().ok_or("path_invalid")?;
    let revision = command["revision"].as_u64().unwrap_or(1);
    let args = command.get("args").cloned().unwrap_or_else(|| json!({}));
    let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let grant = {
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed")?;
        let grant = store.grant_for(&context, &connection_id)?;
        if command["connectorId"].as_str().unwrap_or("local-files") != grant.connector_id
            || command["scope"].as_str().unwrap_or("folder") != grant.scope
            || command["capabilities"]["fileTools"]
                .as_bool()
                .unwrap_or(false)
                != grant.capabilities.file_tools
            || grant.revision != revision
            || command["deviceId"] != context.device_id
            || now_ms() >= expires
            || store.running.contains_key(&id)
        {
            return Err("permission_denied".into());
        }
        store
            .running
            .insert(id.clone(), (connection_id.clone(), cancelled.clone()));
        grant
    };
    let recovery = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "read_failed")?
        .join("local-file-recovery");
    let selected = grant.clone();
    let owner = context.clone();
    let signal = cancelled.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if matches!(operation.as_str(), "asset_original" | "file_preview") {
            return (
                preview::execute(&selected, &operation, &path, &args, &signal, expires)
                    .map(CommandReply::Bytes),
                Vec::new(),
                None,
            );
        }
        let result = local_files_operations::execute(
            &selected, &owner, &operation, &path, &args, &recovery, &signal, expires,
        )
        .map(CommandReply::Json);
        if matches!(result, Err("multiple_matches")) {
            match local_files_operations::candidate_lines(&selected, &path, &args, &signal, expires)
            {
                Ok(candidates) => (result, candidates, None),
                Err(error) => (Err(error), Vec::new(), None),
            }
        } else {
            let detail = if matches!(result, Err("binary_file")) {
                local_files_operations::binary_detail(&selected, &path)
            } else {
                None
            };
            (result, Vec::new(), detail)
        }
    })
    .await
    .map_err(|_| "read_failed")?;
    let state = app.state::<LocalFilesState>();
    let mut store = state.lock().map_err(|_| "read_failed")?;
    store.running.remove(&id);
    if cancelled.load(std::sync::atomic::Ordering::SeqCst) || now_ms() >= expires {
        return Ok(Response::new(
            json!({"ok":false,"error":"cancelled"}).to_string(),
        ));
    }
    if store.grant_for(&context, &connection_id)?.revision != grant.revision {
        return Err("permission_denied".into());
    }
    let value = match result {
        (Ok(CommandReply::Bytes(bytes)), _, _) => return Ok(Response::new(bytes)),
        (Ok(CommandReply::Json(value)), _, _) => json!({"ok":true,"result":value}),
        (Err(error), candidates, _) if error == "multiple_matches" => {
            json!({"ok":false,"error":error,"candidateLines":candidates})
        }
        (Err(error), _, Some((size, file_type))) if error == "binary_file" => {
            json!({"ok":false,"error":error,"size":size,"fileType":file_type})
        }
        (Err(error), _, _) => json!({"ok":false,"error":error}),
    };
    Ok(Response::new(value.to_string()))
}

#[cfg(desktop)]
fn with_lan_grant<F>(
    app: &AppHandle,
    owner_id: &str,
    device_id: &str,
    connection_id: &str,
    revision: u64,
    work: F,
) -> Result<Vec<u8>, &'static str>
where
    F: FnOnce(&Grant, &std::sync::atomic::AtomicBool, u64) -> Result<Vec<u8>, &'static str>,
{
    if [owner_id, device_id, connection_id]
        .iter()
        .any(|s| s.is_empty() || s.len() > 128)
        || revision == 0
    {
        return Err("permission_denied");
    }
    let cancelled = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let mut rand_bytes = [0u8; 16];
    let _ = getrandom::fill(&mut rand_bytes);
    let mut run_id = String::with_capacity(36);
    run_id.push_str("lan_");
    for byte in rand_bytes {
        use std::fmt::Write;
        let _ = write!(run_id, "{byte:02x}");
    }
    let (ctx, grant) = {
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed")?;
        let ctx = store.context.clone().ok_or("permission_denied")?;
        if ctx.owner_id != owner_id || ctx.device_id != device_id {
            return Err("permission_denied");
        }
        let grant = store
            .grant_for(&ctx, connection_id)
            .map_err(|_| "permission_denied")?;
        if grant.connector_id != "local-files"
            || grant.capabilities.file_tools
            || grant.revision != revision
        {
            return Err("permission_denied");
        }
        store
            .running
            .insert(run_id.clone(), (connection_id.to_owned(), cancelled.clone()));
        (ctx, grant)
    };
    let expires = now_ms().saturating_add(25_000);
    let result = work(&grant, &cancelled, expires);
    let state = app.state::<LocalFilesState>();
    let mut store = state.lock().map_err(|_| "read_failed")?;
    store.running.remove(&run_id);
    if cancelled.load(std::sync::atomic::Ordering::SeqCst) || now_ms() >= expires {
        return Err("cancelled");
    }
    let still_valid = store
        .grant_for(&ctx, connection_id)
        .map_err(|_| "permission_denied")?;
    if still_valid.connector_id != "local-files"
        || still_valid.capabilities.file_tools
        || still_valid.revision != revision
    {
        return Err("permission_denied");
    }
    result
}

#[cfg(desktop)]
pub fn execute_lan_file_preview(
    app: &AppHandle,
    owner_id: &str,
    device_id: &str,
    connection_id: &str,
    revision: u64,
    path: &str,
    args: &Value,
) -> Result<Vec<u8>, &'static str> {
    with_lan_grant(app, owner_id, device_id, connection_id, revision, |grant, cancelled, expires| {
        preview::execute(grant, "file_preview", path, args, cancelled, expires)
    })
}

#[cfg(desktop)]
pub fn execute_lan_file_stat(
    app: &AppHandle,
    owner_id: &str,
    device_id: &str,
    connection_id: &str,
    revision: u64,
    path: &str,
) -> Result<Vec<u8>, &'static str> {
    with_lan_grant(app, owner_id, device_id, connection_id, revision, |grant, cancelled, expires| {
        let info = preview::stat_file(grant, path, cancelled, expires)?;
        Ok(info.to_string().into_bytes())
    })
}

#[cfg(desktop)]
pub fn execute_lan_file_range(
    app: &AppHandle,
    owner_id: &str,
    device_id: &str,
    connection_id: &str,
    revision: u64,
    path: &str,
    offset: u64,
    length: u64,
) -> Result<Vec<u8>, &'static str> {
    with_lan_grant(app, owner_id, device_id, connection_id, revision, |grant, cancelled, expires| {
        let (total_size, mod_ms, mut slice) =
            preview::read_file_range(grant, path, offset, length, cancelled, expires)?;
        let mut out = Vec::with_capacity(16 + slice.len());
        out.extend_from_slice(&total_size.to_be_bytes());
        out.extend_from_slice(&mod_ms.to_be_bytes());
        out.append(&mut slice);
        Ok(out)
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(u64::MAX)
}

// ---------------------------------------------------------------------------
// Device-side numeric boundaries
// ---------------------------------------------------------------------------

/// The largest file `edit` will open, 32 MiB.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// One page of `read` returns at most this much text.
pub const MAX_PAGE_BYTES: usize = 65_536;
/// Bound on one input value (`content`, `oldString`, `newString`), matching the server.
pub const MAX_INPUT_BYTES: usize = 65_536;
pub const MAX_READ_LINES: usize = 2_000;
pub const MAX_OFFSET: usize = 1_000_000;
/// Bytes `read` and `grep` inspect at the start of a file to decide it is binary.
pub const SNIFF_BYTES: usize = 65_536;
pub const SCAN_DEADLINE_MS: u64 = 15_000;
pub const SCAN_RECEIPT_MARGIN_MS: u64 = 2_000;
pub const SCAN_VISITS: u64 = 100_000;
pub const SCAN_QUEUE: usize = 10_000;
pub const SCAN_RESULTS: usize = 200;
pub const GREP_LIMIT_MAX: usize = 200;
pub const GREP_LIMIT_DEFAULT: usize = 100;
pub const GREP_TEXT_CHARS: usize = 300;
pub const GREP_TEXT_LEAD: usize = 100;
pub const GREP_WINDOW_OVERLAP: usize = 4 * 1024;
pub const GREP_LINE_BYTES: usize = 64 * 1024;
pub const GREP_SCAN_BYTES: u64 = 256 * 1024 * 1024;
pub const GREP_PAYLOAD_BYTES: usize = 128 * 1024;
pub const GREP_MATCH_OVERHEAD: usize = 32;
pub const PATTERN_CHARS: usize = 500;
pub const REGEX_SIZE_BYTES: usize = 1 << 20;

// ---------------------------------------------------------------------------
// Binary file detection
// ---------------------------------------------------------------------------

/// The kind of a file from its first bytes, or `unknown`.
pub fn file_type(head: &[u8]) -> &'static str {
    if head.starts_with(b"SQLite format 3\0") {
        "sqlite"
    } else if head.starts_with(b"%PDF-") {
        "pdf"
    } else if head.starts_with(&[0x50, 0x4b, 0x03, 0x04]) {
        "zip"
    } else if head.starts_with(&[0x1f, 0x8b]) {
        "gzip"
    } else if head.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        "png"
    } else if head.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpeg"
    } else if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        "gif"
    } else {
        "unknown"
    }
}

/// The size and kind of a file that `read` refused as binary, for the failure receipt.
pub fn describe_binary(path: &std::path::Path) -> Option<(u64, &'static str)> {
    use std::io::Read;
    let mut file = crate::local_files_text::open_regular(path).ok()?;
    let size = file.metadata().ok()?.len();
    let mut head = vec![0u8; SNIFF_BYTES];
    let count = file.read(&mut head).ok()?;
    Some((size, file_type(&head[..count])))
}

/// True when the leading bytes hold a NUL or start with a known binary header.
pub fn is_binary(head: &[u8]) -> bool {
    head.contains(&0) || file_type(head) != "unknown"
}

#[cfg(test)]
mod binary_tests {
    use super::*;

    #[test]
    fn names_common_headers_and_flags_nul() {
        let mut sqlite = b"SQLite format 3\0".to_vec();
        sqlite.extend_from_slice(&[0u8; 32]);
        assert_eq!(file_type(&sqlite), "sqlite");
        assert!(is_binary(&sqlite));
        assert_eq!(file_type(b"%PDF-1.7\n"), "pdf");
        assert_eq!(file_type(&[0x50, 0x4b, 0x03, 0x04, 1]), "zip");
        assert_eq!(file_type(&[0x1f, 0x8b, 8]), "gzip");
        assert_eq!(
            file_type(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
            "png"
        );
        assert_eq!(file_type(&[0xff, 0xd8, 0xff, 0xe0]), "jpeg");
        assert_eq!(file_type(b"GIF89a.."), "gif");
        assert_eq!(file_type(b"plain text"), "unknown");
        assert!(!is_binary(b"plain text\n{\"a\":1}"));
        assert!(is_binary(b"text\0more"));
        assert_eq!(file_type(b"text\0more"), "unknown");
    }
}
