// Only the native chooser creates a read capability. A saved reference can reveal but never read.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, WebviewWindow};

#[derive(Default)]
pub struct Selections(Mutex<HashMap<String, (String, Source)>>);

#[derive(Serialize, Deserialize)]
struct Source {
    path: PathBuf,
    fingerprint: String,
}

#[derive(Serialize)]
pub struct Picked {
    token: String,
    name: String,
    mime: &'static str,
    size: u64,
}

fn fingerprint(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || crate::local_files_text::link_like(&meta) {
        return None;
    }
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}", meta.dev(), meta.ino())
    };
    #[cfg(not(unix))]
    let identity = format!("{:?}", meta.created().ok()?);
    Some(format!(
        "{}:{}:{:?}",
        identity,
        meta.len(),
        meta.modified().ok()?
    ))
}

#[cfg(target_os = "macos")]
fn choose(_: &WebviewWindow) -> Result<Vec<PathBuf>, ()> {
    extern "C" {
        fn yonder_pick_chat_files() -> *mut std::os::raw::c_char;
        fn yonder_release_read_folder(ptr: *mut std::os::raw::c_char);
    }
    unsafe {
        let ptr = yonder_pick_chat_files();
        if ptr.is_null() {
            return Err(());
        }
        let result = serde_json::from_slice(std::ffi::CStr::from_ptr(ptr).to_bytes());
        yonder_release_read_folder(ptr);
        result.map_err(|_| ())
    }
}

#[cfg(windows)]
fn choose(window: &WebviewWindow) -> Result<Vec<PathBuf>, ()> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let mut buf = vec![0u16; 65536];
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.hwndOwner = window.hwnd().map_err(|_| ())?.0;
    dialog.lpstrFile = buf.as_mut_ptr();
    dialog.nMaxFile = buf.len() as u32;
    dialog.Flags = OFN_ALLOWMULTISELECT | OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 {
            Ok(vec![])
        } else {
            Err(())
        };
    }
    let mut paths = buf
        .split(|v| *v == 0)
        .take_while(|v| !v.is_empty())
        .map(|v| PathBuf::from(std::ffi::OsString::from_wide(v)));
    let first = paths.next().ok_or(())?;
    let files: Vec<_> = paths.map(|name| first.join(name)).collect();
    Ok(if files.is_empty() { vec![first] } else { files })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn choose(_: &WebviewWindow) -> Result<Vec<PathBuf>, ()> {
    Err(())
}

#[tauri::command]
pub async fn pick_chat_files(window: WebviewWindow) -> Result<Vec<Picked>, ()> {
    if !window.is_focused().unwrap_or(false) {
        return Err(());
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let parent = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(choose(&parent));
        })
        .map_err(|_| ())?;
    let paths = rx.await.map_err(|_| ())??;

    let mut batch = HashMap::new();
    let mut picked = Vec::new();
    for path in paths.into_iter().take(11) {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|_| ())?;
        let token = format!("{:032x}", u128::from_le_bytes(bytes));
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or(())?
            .to_owned();
        let mime = crate::local_files::preview::mime_type(&path);
        let size = fs::metadata(&path).map_err(|_| ())?.len();
        let fingerprint = fingerprint(&path).ok_or(())?;
        batch.insert(
            token.clone(),
            (window.label().to_owned(), Source { path, fingerprint }),
        );
        picked.push(Picked {
            token,
            name,
            mime,
            size,
        });
    }
    let state = window.state::<Selections>();
    let mut pending = state.0.lock().map_err(|_| ())?;
    pending.retain(|_, (label, _)| label != window.label());
    pending.extend(batch);
    Ok(picked)
}

fn reference(window: &WebviewWindow, token: &str) -> Result<PathBuf, ()> {
    if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(());
    }
    Ok(window
        .path()
        .app_cache_dir()
        .map_err(|_| ())?
        .join("chat-sources")
        .join(token))
}

#[tauri::command]
pub async fn read_chat_selection(
    window: WebviewWindow,
    token: String,
) -> Result<tauri::ipc::Response, ()> {
    let (label, source) = window
        .state::<Selections>()
        .0
        .lock()
        .map_err(|_| ())?
        .remove(&token)
        .ok_or(())?;
    if label != window.label() {
        return Err(());
    }
    let record = reference(&window, &token)?;
    tauri::async_runtime::spawn_blocking(move || {
        const LIMIT: u64 = 64 * 1024 * 1024;
        let mut bytes = Vec::new();
        if fingerprint(&source.path).as_ref() != Some(&source.fingerprint) {
            return Err(());
        }
        fs::File::open(&source.path)
            .map_err(|_| ())?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| ())?;
        if bytes.len() as u64 > LIMIT
            || fingerprint(&source.path).as_ref() != Some(&source.fingerprint)
        {
            return Err(());
        }
        // Cache failures must not prevent sending.
        let _ = save_reference(&record, &source);
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| ())?
}

fn save_reference(record: &Path, source: &Source) -> std::io::Result<()> {
    let dir = record.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&serde_json::to_vec(source)?)?;
    tmp.persist_noclobber(record)?;
    Ok(())
}

#[tauri::command]
pub async fn check_chat_source(
    window: WebviewWindow,
    token: String,
    reveal: bool,
) -> Result<bool, ()> {
    let record = reference(&window, &token)?;
    let Some(source) = fs::read(record)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Source>(&bytes).ok())
    else {
        return Ok(false);
    };
    if fingerprint(&source.path).as_ref() != Some(&source.fingerprint) {
        return Ok(false);
    }
    if reveal {
        tauri_plugin_opener::reveal_item_in_dir(source.path).map_err(|_| ())?;
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moved_or_replaced_sources_do_not_match() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("测试.zip");
        fs::write(&path, b"first").unwrap();
        let fingerprint_before = fingerprint(&path).unwrap();
        fs::rename(&path, dir.path().join("moved.zip")).unwrap();
        assert!(fingerprint(&path).is_none());
        fs::write(&path, b"second").unwrap();
        assert_ne!(fingerprint_before, fingerprint(&path).unwrap());
        assert!(fingerprint(dir.path()).is_none());
    }
}
