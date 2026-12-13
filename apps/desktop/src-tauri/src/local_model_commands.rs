//! The local model file's commands (SPEC §6.3): the file's status, the debounced watcher that
//! reloads it, and the payload the page syncs to the server. The key never leaves this process.

use crate::device_model::{Context, DeviceModelState};
use crate::local_model_config::{
    self, endpoint_uuid, LoadError, Loaded, Protocol, DEBOUNCE_WINDOW,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    /// Where the file is read from, so the settings page can name it.
    pub path: String,
    /// The endpoints in service right now (the last good list), as the sync names them.
    pub endpoints: Vec<Value>,
    /// The newest load's error, when the file on disk is not the one in service.
    pub last_error: Option<String>,
    /// When the endpoints in service were last loaded.
    pub last_synced_at: Option<String>,
    /// The file changed but its debounce window has not closed yet.
    pub reloading: bool,
}

#[derive(Default)]
pub struct LocalModelState(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    owner: Option<(String,String)>,
    watcher: u64,
    /// The last good list, kept in service while a newer file is broken.
    endpoints: Vec<Value>,
    last_error: Option<String>,
    last_synced_at: Option<SystemTime>,
    /// The file's fingerprint at the last load, so an unchanged file is not reloaded.
    fingerprint: Option<u64>,
}

fn now_iso(time: SystemTime) -> String {
    let seconds = time
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0);
    // A fixed-format UTC timestamp; the page only shows it, never parses it back.
    let days = seconds / 86_400;
    let clock = seconds % 86_400;
    let (year, month, day) = civil_from_days(days as i64);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        clock / 3600,
        (clock % 3600) / 60,
        clock % 60
    )
}

/// Howard Hinnant's days-to-civil conversion; no date library for one timestamp.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}

/// One endpoint as the server's `PUT /v1/providers/device-sync` expects: no address, no key.
fn sync_endpoint(endpoint: &local_model_config::Endpoint, owner_id: &str, device_id: &str) -> Value {
    let endpoint_id = if local_model_config::slug(&endpoint.id) {
        endpoint_uuid(owner_id, device_id, &endpoint.id)
    } else {
        endpoint.id.clone()
    };
    let mut value = json!({
        "endpointId": endpoint_id,
        "revision": 1,
        "name": endpoint.name,
        "protocol": protocol_name(endpoint.protocol),
        "notePolicy": match endpoint.note_policy {
            local_model_config::NotePolicy::SeedOnly => "seed_only",
            local_model_config::NotePolicy::LocalOverride => "local_override",
        },
        "models": endpoint.models.iter().map(sync_model).collect::<Vec<_>>(),
    });
    if let Some(note) = endpoint.note.as_ref().filter(|note| !note.is_empty()) {
        value["note"] = json!(note);
    }
    value
}

/// One model as the sync names it: what it declares, and nothing about a key or an address.
fn sync_model(model: &local_model_config::Model) -> Value {
    let mut value = json!({ "id": model.id });
    if let Some(name) = &model.name {
        value["name"] = json!(name);
    }
    if let Some(context_length) = model.context_length {
        value["contextLength"] = json!(context_length);
    }
    if let Some(max_output) = model.max_output {
        value["maxOutput"] = json!(max_output);
    }
    if let Some(efforts) = model.efforts.as_ref().filter(|levels| !levels.is_empty()) {
        value["efforts"] = json!(efforts);
    }
    if let Some(note) = model.note.as_ref().filter(|note| !note.is_empty()) {
        value["note"] = json!(note);
    }
    value
}

fn protocol_name(protocol: Protocol) -> &'static str {
    match protocol {
        Protocol::OpenaiChat => "openai-chat",
        Protocol::OpenaiResponses => "openai-responses",
        Protocol::AnthropicMessages => "anthropic-messages",
        Protocol::GeminiNative => "gemini-native",
    }
}

/// Load the file into service. A broken file keeps the endpoints already in service and records the
/// real error; a missing file simply means nothing to sync.
fn reload(app: &AppHandle, state: &LocalModelState, owner_id: &str, device_id: &str) -> LocalModelStatus {
    let path = local_model_config::config_path();
    let mut inner = state.0.lock().expect("local model state");
    if !inner.owner.as_ref().is_some_and(|(owner,device)| owner==owner_id && device==device_id) {
        // A cached last-good declaration belongs to the owner/device that derived its IDs.
        inner.endpoints.clear();
        inner.fingerprint = None;
        inner.last_synced_at = None;
        inner.owner = Some((owner_id.into(),device_id.into()));
    }
    let mut last_error = None;
    if let Some(path) = path.as_deref() {
        match local_model_config::load(path) {
            Ok(Loaded { endpoints, .. }) => {
                inner.endpoints = endpoints
                    .iter()
                    .map(|endpoint| sync_endpoint(endpoint, owner_id, device_id))
                    .collect();
                inner.fingerprint = local_model_config::fingerprint(path).map(|(hash, _)| hash);
                inner.last_synced_at = Some(SystemTime::now());
            }
            Err(LoadError::Missing) => {
                inner.endpoints.clear();
                inner.fingerprint = None;
                inner.last_synced_at = Some(SystemTime::now());
            }
            Err(error) => last_error = Some(error.message()),
        }
    }
    inner.last_error = last_error;
    let _ = app.emit("device-model-config-changed", ());
    status(&inner)
}

fn status(inner: &Inner) -> LocalModelStatus {
    LocalModelStatus {
        path: local_model_config::config_path()
            .map(|path| path.display().to_string())
            .unwrap_or_default(),
        endpoints: inner.endpoints.clone(),
        last_error: inner.last_error.clone(),
        last_synced_at: inner.last_synced_at.map(now_iso),
        reloading: false,
    }
}

/// The endpoints in service, as the page sends them to the server. Read by `DeviceModelRuntime`
/// after a change, so the sync carries the last good list even when the file is broken.
#[tauri::command]
pub fn local_model_endpoints(state: State<'_, LocalModelState>) -> Vec<Value> {
    state.0.lock().map(|inner| inner.endpoints.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn local_model_status(state: State<'_, LocalModelState>) -> LocalModelStatus {
    state.0.lock().map(|inner| status(&inner)).unwrap_or(LocalModelStatus {
        path: String::new(),
        endpoints: Vec::new(),
        last_error: None,
        last_synced_at: None,
        reloading: false,
    })
}

/// Reload now, e.g. when the settings page opens.
#[tauri::command]
pub fn local_model_reload(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, LocalModelState>,
    owner_id: String,
    device_id: String,
) -> LocalModelStatus {
    let _ = window;
    reload(&app, &state, &owner_id, &device_id)
}

/// Write the empty template the first time, with the directory 0700 and the file 0600 (SPEC §6.1).
#[tauri::command]
pub fn local_model_scaffold() -> Result<String, String> {
    let path = local_model_config::config_path().ok_or("no home directory")?;
    if path.exists() {
        return Ok(path.display().to_string());
    }
    let directory = path.parent().ok_or("no home directory")?;
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700)).map_err(|error| error.to_string())?;
    }
    let template = json!({ "version": 1, "endpoints": [] });
    fs::write(&path, serde_json::to_vec_pretty(&template).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(|error| error.to_string())?;
    }
    Ok(path.display().to_string())
}

/// Start the file watcher: poll the fingerprint every second and reload 500 ms after a change
/// settles. A broken file never clears what is in service (SPEC §6.3).
#[tauri::command]
pub async fn local_model_watch(window: WebviewWindow, app: AppHandle, context: Context) -> Result<(), String> {
    let device = app.state::<DeviceModelState>();
    let (generation, logout) = device.watch_scope(&window,&context)?;
    let state = app.state::<LocalModelState>();
    let watcher = device.in_scope(&context,generation,||{
        reload(&app, &state, &context.owner_id, &context.device_id);
        let mut inner = state.0.lock().map_err(|_|"device_unavailable")?;
        inner.watcher = inner.watcher.wrapping_add(1);
        Ok(inner.watcher)
    })?;
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut seen = local_model_config::config_path()
            .and_then(|path| local_model_config::fingerprint(&path))
            .map(|(hash, _)| hash);
        let mut pending: Option<std::time::Instant> = None;
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let state = handle.state::<LocalModelState>();
            if logout.has_changed().is_err() || !state.0.lock().is_ok_and(|inner|inner.watcher==watcher) {
                return;
            }
            let Some(path) = local_model_config::config_path() else {
                return;
            };
            let fingerprint = local_model_config::fingerprint(&path).map(|(hash, _)| hash);
            if fingerprint != seen {
                // A save is often several writes: wait for the file to stop changing.
                seen = fingerprint;
                pending = Some(std::time::Instant::now());
                continue;
            }
            if pending.is_some_and(|started| started.elapsed() >= DEBOUNCE_WINDOW) {
                pending = None;
                let device = handle.state::<DeviceModelState>();
                if device.in_scope(&context,generation,||{
                    reload(&handle, &state, &context.owner_id, &context.device_id);
                    Ok(())
                }).is_err() {
                    return;
                }
            }
        }
    });
    Ok(())
}

/// A directory the app may write beside the file; used by tests and the scaffold's caller.
pub fn config_directory() -> Option<PathBuf> {
    local_model_config::config_path().and_then(|path| path.parent().map(PathBuf::from))
}

#[cfg(test)]
#[path = "local_model_config_test.rs"]
mod tests;
