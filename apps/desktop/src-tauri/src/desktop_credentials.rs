use crate::env_paths::{IDENTIFIER, LOCAL_DEBUG_PROFILE, app_local_data_root};
use keyring::{Entry, Error};
use std::collections::BTreeMap;
use std::path::PathBuf;
use tauri::{Manager, WebviewWindow};

const REFRESH_ACCOUNT: &str = "refresh-token";
const UNAVAILABLE: &str = "endpoint_unavailable";

/// In local debug builds, never touch the OS Keychain so macOS never interrupts development
/// with Keychain authorization dialogs. Store tokens in an app-private debug JSON file instead.
fn use_debug_file_store() -> bool {
    cfg!(debug_assertions) || LOCAL_DEBUG_PROFILE
}

fn debug_store_path() -> Result<PathBuf, &'static str> {
    let dir = app_local_data_root().ok_or(UNAVAILABLE)?;
    std::fs::create_dir_all(&dir).map_err(|_| UNAVAILABLE)?;
    Ok(dir.join("dev-credentials.json"))
}

fn read_debug_store(key: &str) -> Result<Option<String>, &'static str> {
    let path = debug_store_path()?;
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };
    let map: BTreeMap<String, String> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(map.get(key).cloned())
}

fn write_debug_store(key: &str, value: Option<&str>) -> Result<(), &'static str> {
    let path = debug_store_path()?;
    let mut map: BTreeMap<String, String> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    match value {
        Some(v) => {
            map.insert(key.to_string(), v.to_string());
        }
        None => {
            map.remove(key);
        }
    }
    let json = serde_json::to_string_pretty(&map).map_err(|_| UNAVAILABLE)?;
    std::fs::write(&path, json).map_err(|_| UNAVAILABLE)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn main_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() != "main" || (LOCAL_DEBUG_PROFILE && window.app_handle().config().identifier != IDENTIFIER) {
        return Err(UNAVAILABLE);
    }
    Ok(())
}

fn read(entry: Entry) -> Result<Option<String>, &'static str> {
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err(UNAVAILABLE),
    }
}

#[tauri::command]
pub fn get_desktop_refresh_token(window: WebviewWindow) -> Result<Option<String>, &'static str> {
    main_window(&window)?;
    if use_debug_file_store() {
        return read_debug_store(REFRESH_ACCOUNT);
    }
    read(Entry::new(IDENTIFIER, REFRESH_ACCOUNT).map_err(|_| UNAVAILABLE)?)
}

#[tauri::command]
pub fn set_desktop_refresh_token(window: WebviewWindow, value: Option<String>) -> Result<(), &'static str> {
    main_window(&window)?;
    if use_debug_file_store() {
        return write_debug_store(REFRESH_ACCOUNT, value.as_deref());
    }
    let entry = Entry::new(IDENTIFIER, REFRESH_ACCOUNT).map_err(|_| UNAVAILABLE)?;
    match value {
        Some(token) => entry.set_password(&token).map_err(|_| UNAVAILABLE),
        None => remove(entry),
    }
}

fn remove(entry: Entry) -> Result<(), &'static str> {
    match entry.delete_credential() {
        Ok(()) | Err(Error::NoEntry) => Ok(()),
        Err(_) => Err(UNAVAILABLE),
    }
}

fn model_entry(owner: &str, device: &str, endpoint: &str) -> Result<Entry, &'static str> {
    // All three IDs have already been validated and cannot contain a colon.
    Entry::new(&format!("{IDENTIFIER}.device-model"), &format!("{owner}:{device}:{endpoint}")).map_err(|_| UNAVAILABLE)
}

pub fn read_model_key(owner: &str, device: &str, endpoint: &str) -> Result<Option<String>, &'static str> {
    if use_debug_file_store() {
        return read_debug_store(&format!("model:{owner}:{device}:{endpoint}"));
    }
    read(model_entry(owner, device, endpoint)?)
}

pub fn store_model_key(owner: &str, device: &str, endpoint: &str, key: &str) -> Result<(), &'static str> {
    super::device_model_http::validate_key(key)?;
    if use_debug_file_store() {
        return write_debug_store(&format!("model:{owner}:{device}:{endpoint}"), Some(key));
    }
    model_entry(owner, device, endpoint)?.set_password(key).map_err(|_| UNAVAILABLE)
}

pub fn remove_model_key(owner: &str, device: &str, endpoint: &str) {
    if use_debug_file_store() {
        let _ = write_debug_store(&format!("model:{owner}:{device}:{endpoint}"), None);
        return;
    }
    if let Ok(entry) = model_entry(owner, device, endpoint) {
        let _ = remove(entry);
    }
}

pub(crate) fn chatgpt_encryption_key(
    owner: &str, device: &str, create: bool,
) -> Result<[u8; 32], &'static str> {
    if use_debug_file_store() {
        let store_key = format!("chatgpt:{owner}:{device}");
        if let Ok(Some(hex)) = read_debug_store(&store_key) {
            if let Ok(bytes) = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, hex) {
                if let Ok(arr) = bytes.try_into() {
                    return Ok(arr);
                }
            }
        }
        if !create {
            return Err("storage_error");
        }
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).map_err(|_| "storage_error")?;
        let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, key);
        write_debug_store(&store_key, Some(&encoded)).map_err(|_| "storage_error")?;
        return Ok(key);
    }
    let entry = Entry::new(&format!("{IDENTIFIER}.chatgpt"), &format!("{owner}:{device}"))
        .map_err(|_| "storage_error")?;
    match entry.get_secret() {
        Ok(bytes) => bytes.try_into().map_err(|_| "storage_error"),
        Err(Error::NoEntry) if create => {
            let mut key = [0; 32];
            getrandom::fill(&mut key).map_err(|_| "storage_error")?;
            entry.set_secret(&key).map_err(|_| "storage_error")?;
            Ok(key)
        }
        Err(_) => Err("storage_error"),
    }
}
