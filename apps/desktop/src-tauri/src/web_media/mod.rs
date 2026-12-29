//! Device-only reader. The webview can reference staged media by a per-owner random
//! handle, never pass a local path, executable, arbitrary header or upload target.
#[cfg(mobile)]
mod mobile;
mod network;
mod store;
mod transform;
use serde_json::{json, Value};
use std::{
    fs::File,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager,
};

type Result<T> = std::result::Result<T, &'static str>;
const MIB: u64 = 1024 * 1024;
static JOBS: Mutex<Vec<Arc<Job>>> = Mutex::new(vec![]);
struct Job {
    #[cfg(mobile)]
    app: AppHandle,
    #[cfg(mobile)]
    key: u64,
    owner: String,
    id: String,
    expires: Instant,
    stop: AtomicBool,
}
impl Job {
    fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::Acquire) {
            Err("cancelled")
        } else if Instant::now() >= self.expires {
            Err("timeout")
        } else {
            Ok(())
        }
    }
    fn remaining(&self) -> Result<Duration> {
        self.check()?;
        Ok(self.expires.saturating_duration_since(Instant::now()))
    }
}
struct Ticket(Arc<Job>);
impl Drop for Ticket {
    fn drop(&mut self) {
        if let Ok(mut jobs) = JOBS.lock() {
            jobs.retain(|j| !Arc::ptr_eq(j, &self.0))
        }
    }
}
fn root(app: &AppHandle) -> Result<PathBuf> {
    #[cfg(target_os = "ios")]
    let root = app.path().cache_dir();
    #[cfg(not(target_os = "ios"))]
    let root = app.path().app_cache_dir();
    Ok(root.map_err(|_| "file_unavailable")?.join("link-media-v1"))
}
async fn work(
    app: AppHandle,
    owner: String,
    id: String,
    _foreground: bool,
    task: impl FnOnce(PathBuf, &Job) -> Result<Value> + Send + 'static,
) -> Result<Value> {
    if id.is_empty() || id.len() > 128 {
        return Err("invalid_input");
    }
    let base = root(&app)?;
    let ticket = {
        let mut jobs = JOBS.lock().map_err(|_| "media_unavailable")?;
        if jobs.len() >= 4 {
            return Err("media_unavailable");
        }
        let job = Arc::new(Job {
            #[cfg(mobile)]
            app: app.clone(),
            #[cfg(mobile)]
            key: {
                static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
                NEXT.fetch_add(1, Ordering::Relaxed)
            },
            owner,
            id,
            expires: Instant::now() + Duration::from_secs(100),
            stop: AtomicBool::new(false),
        });
        jobs.push(job.clone());
        Ticket(job)
    };
    tauri::async_runtime::spawn_blocking(move || {
        let ticket = ticket;
        #[cfg(mobile)]
        mobile::begin(&app, &ticket.0, _foreground)?;
        let dir = store::owner_dir(&base, &ticket.0.owner)?;
        let result = task(dir, &ticket.0);
        ticket.0.check()?;
        result
    })
    .await
    .map_err(|_| "media_unavailable")?
}

#[tauri::command]
fn ready(app: AppHandle) -> Value {
    if let Ok(path) = root(&app) {
        tauri::async_runtime::spawn_blocking(move || store::cleanup(&path));
    }
    json!({"version":1,"transform":cfg!(mobile)||transform::binary().is_some()})
}
#[tauri::command]
fn cancel(request_id: String) {
    if let Ok(jobs) = JOBS.lock() {
        for j in jobs.iter().filter(|j| j.id == request_id) {
            j.stop.store(true, Ordering::Release)
        }
    }
}
#[tauri::command]
async fn clear_media(app: AppHandle, owner: String) -> Result<()> {
    let dir = store::owner_dir(&root(&app)?, &owner)?;
    if let Ok(jobs) = JOBS.lock() {
        for j in jobs.iter().filter(|j| j.owner == owner) {
            j.stop.store(true, Ordering::Release)
        }
    }
    store::clear(&dir)
}
#[tauri::command]
async fn fetch_public(
    app: AppHandle,
    owner: String,
    request_id: String,
    url: String,
    kind: String,
    referer: Option<String>,
) -> Result<Value> {
    work(
        app,
        owner,
        request_id,
        kind == "file",
        move |dir, job| match kind.as_str() {
            "text" => {
                let mut data = vec![];
                let (url, mime, size) =
                    network::download(&url, referer.as_deref(), &mut data, 4 * MIB, true, job)?;
                let text = String::from_utf8(data).map_err(|_| "media_unavailable")?;
                Ok(json!({"url":url.as_str(),"text":text,"size":size,"mimeType":mime}))
            }
            "file" => {
                let tmp = tempfile::tempdir_in(&dir).map_err(|_| "file_unavailable")?;
                let src = tmp.path().join("download");
                let file = File::create(&src).map_err(|_| "file_unavailable")?;
                let (_, mime, _) =
                    network::download(&url, referer.as_deref(), file, 300 * MIB, false, job)?;
                let ext = store::identify(&src, &mime)?;
                store::save(&dir, &src, ext, job)
            }
            _ => Err("invalid_input"),
        },
    )
    .await
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn process_media(
    app: AppHandle,
    owner: String,
    request_id: String,
    id: String,
    action: String,
    audio_id: Option<String>,
    start_seconds: Option<f64>,
    end_seconds: Option<f64>,
) -> Result<Value> {
    work(
        app,
        owner,
        request_id,
        matches!(action.as_str(), "clip" | "frame" | "audio"),
        move |dir, job| {
            let src = store::find(&dir, &id)?;
            let audio = audio_id.map(|v| store::find(&dir, &v)).transpose()?;
            let mut result = transform::process(
                &src,
                audio.as_deref(),
                &action,
                start_seconds.unwrap_or_default(),
                end_seconds,
                job,
            )?;
            if matches!(action.as_str(), "frame" | "image") {
                let file = store::find(&dir, result["id"].as_str().ok_or("file_unavailable")?)?;
                job.check()?;
                let text = recognize(&file);
                result["ocr"] = json!(match text.as_deref() {
                    None => "unavailable",
                    Some("") => "empty",
                    Some(_) => "recognized",
                });
                if let Some(value) = text {
                    result["text"] = Value::String(value)
                }
            }
            Ok(result)
        },
    )
    .await
}
#[tauri::command]
async fn export_media(
    app: AppHandle,
    owner: String,
    id: String,
    request_id: Option<String>,
) -> Result<Value> {
    work(
        app.clone(),
        owner,
        request_id.unwrap_or_else(|| id.clone()),
        true,
        move |dir, job| {
            let src = store::find(&dir, &id)?;
            job.check()?;
            #[cfg(desktop)]
            {
                let dest = app.path().download_dir().map_err(|_| "file_unavailable")?;
                store::export(&src, &dest, job)
            }
            #[cfg(mobile)]
            {
                let ext = src
                    .extension()
                    .and_then(|x| x.to_str())
                    .ok_or("file_unavailable")?;
                let file = store::describe(&src, ext)?;
                let request = json!({
                    "action":"export","id":job.key(),"source":src,
                    "name":file["name"],"type":file["mimeType"]
                });
                let name = tauri_plugin_background_tasks::device_media(&app, request)?
                    .ok_or("file_unavailable")?;
                Ok(json!({"name":name}))
            }
        },
    )
    .await
}

pub fn init() -> TauriPlugin<tauri::Wry> {
    Builder::new("yonder-web-media")
        .invoke_handler(tauri::generate_handler![
            ready,
            fetch_public,
            process_media,
            export_media,
            cancel,
            clear_media
        ])
        .build()
}

#[cfg(all(test, desktop))]
mod tests;

#[cfg(target_vendor = "apple")]
fn recognize(path: &std::path::Path) -> Option<String> {
    use std::ffi::{c_char, CStr, CString};
    extern "C" {
        fn yonder_web_media_text(path: *const c_char) -> *mut c_char;
    }
    let path = CString::new(path.to_str()?).ok()?;
    let text = unsafe { yonder_web_media_text(path.as_ptr()) };
    if text.is_null() {
        return None;
    }
    let value = unsafe { CStr::from_ptr(text) }
        .to_string_lossy()
        .chars()
        .take(12000)
        .collect();
    unsafe { libc::free(text.cast()) };
    Some(value)
}
#[cfg(not(target_vendor = "apple"))]
fn recognize(_path: &std::path::Path) -> Option<String> {
    None
}
