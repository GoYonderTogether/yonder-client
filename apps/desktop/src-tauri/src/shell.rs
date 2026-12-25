//! Tauri commands for the terminal connector: `shell_execute`, the runner's restart check, and the
//! background watcher that tells the webview a job finished.
//!
//! Authorization is checked here against the device's own grant store, not only on the server: a
//! command must name a `computer-control` connection whose grant carries `terminal: true`, be for
//! the current owner/device/session, and not have expired. The same checks `local_files_execute`
//! makes, because a device command must never trust its sender (TOOLS-V3 §4).
//!
//! The watcher emits `shell-job-finished` to the main window; the webview turns each one into the
//! realtime `shell.job.finished` event. Keeping the socket out of Rust means the event uses the same
//! path as every other connector event, including its one-retry behaviour while reconnecting.

use crate::local_files_store::{Capabilities, Context, LocalFilesState};
use crate::local_files_text::now_ms;
use crate::shell_jobs::Job;
use crate::shell_job as shell_jobs_ops;
use crate::shell_runner::{self, Runner};
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{ipc::Response, AppHandle, Emitter, Manager, WebviewWindow};

/// The app-managed runner. One per process: jobs belong to the device, not to a connection.
pub struct ShellState(pub Arc<Runner>);

const WATCH_MS: u64 = 700;

fn runner<'a>(app: &'a AppHandle) -> tauri::State<'a, ShellState> {
    app.state::<ShellState>()
}

/// The terminal's files: `jobs.json` next to the grant library, and one directory per job beneath.
pub fn init(app: &AppHandle) -> Result<Runner, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "read_failed".to_string())?;
    let root = base.join("shell-jobs");
    std::fs::create_dir_all(&root).map_err(|_| "read_failed".to_string())?;
    Ok(Runner::new(base.join("jobs.json"), root))
}

/// Check the grant a shell command names, then register it as running so a second command with the
/// same id cannot land twice.
fn authorize(app: &AppHandle, context: &Context, command: &Value) -> Result<(), String> {
    let operation = command["operation"].as_str().unwrap_or("");
    if !matches!(operation, "shell" | "shell_job") {
        return Err("permission_denied".into());
    }
    let connection_id = command["connectionId"]
        .as_str()
        .ok_or("permission_denied")?;
    let id = command["id"].as_str().ok_or("permission_denied")?;
    let expires = command["expiresAtMs"].as_u64().ok_or("permission_denied")?;
    let revision = command["revision"].as_u64().unwrap_or(1);
    let state = app.state::<LocalFilesState>();
    let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
    let grant = store.grant_for(context, connection_id)?;
    let granted: Capabilities = grant.capabilities.clone();
    let commanded = &command["capabilities"];
    let asked = Capabilities {
        file_tools: commanded["fileTools"].as_bool().unwrap_or(false),
        terminal: commanded["terminal"].as_bool().unwrap_or(false),
        desktop: commanded["desktop"].as_bool().unwrap_or(false),
        browser: commanded["browser"].as_bool().unwrap_or(false),
    };
    if grant.connector_id != "computer-control"
        || !granted.terminal
        || !asked.terminal
        || asked.file_tools != granted.file_tools
        || asked.desktop != granted.desktop
        || asked.browser != granted.browser
        || commanded["terminal"].as_bool() != Some(true)
        || command["connectorId"].as_str() != Some("computer-control")
        || grant.revision != revision
        || command["deviceId"] != context.device_id
        || now_ms() >= expires
        || store.running.contains_key(id)
    {
        return Err("permission_denied".into());
    }
    store.running.insert(
        id.to_owned(),
        (
            connection_id.to_owned(),
            Arc::new(AtomicBool::new(false)),
        ),
    );
    Ok(())
}

#[tauri::command]
pub async fn shell_execute(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    command: Value,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    let id = command["id"].as_str().ok_or("path_invalid")?.to_owned();
    let connection_id = command["connectionId"]
        .as_str()
        .ok_or("path_invalid")?
        .to_owned();
    let operation = command["operation"]
        .as_str()
        .ok_or("path_invalid")?
        .to_owned();
    let expires = command["expiresAtMs"].as_u64().ok_or("path_invalid")?;
    let args = command.get("args").cloned().unwrap_or_else(|| json!({}));
    authorize(&app, &context, &command)?;

    let cancelled = {
        let state = app.state::<LocalFilesState>();
        let store = state.lock().map_err(|_| "read_failed".to_string())?;
        store
            .running
            .get(&id)
            .map(|(_, flag)| flag.clone())
            .ok_or("permission_denied")?
    };
    let runner = runner(&app).0.clone();
    let work = {
        let runner = runner.clone();
        let operation = operation.clone();
        let connection_id = connection_id.clone();
        let command_id = id.clone();
        let cancelled = cancelled.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if operation == "shell" {
                shell_runner::start(&runner, &connection_id, &command_id, &args, &cancelled, expires)
            } else {
                let action = args.get("action").and_then(Value::as_str).ok_or("path_invalid")?;
                shell_jobs_ops::job(&runner, action, &args, &cancelled, expires)
            }
        })
        .await
        .map_err(|_| "read_failed".to_string())?
    };

    let state = app.state::<LocalFilesState>();
    let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
    store.running.remove(&id);
    if cancelled.load(Ordering::SeqCst) || now_ms() >= expires {
        return Ok(Response::new(
            json!({"ok":false,"error":"cancelled"}).to_string(),
        ));
    }
    if store.grant_for(&context, &connection_id)?.revision != command["revision"].as_u64().unwrap_or(1) {
        return Err("permission_denied".into());
    }
    drop(store);
    let body = match work {
        Ok(result) => json!({"ok": true, "result": result}),
        Err(error) => json!({"ok": false, "error": error}),
    };
    Ok(Response::new(body.to_string()))
}

/// The user stopped the round: end the tree the command left running. Safe after the command has
/// already answered `done` (no job to kill), and safe to repeat.
#[tauri::command]
pub async fn shell_cancel(
    app: AppHandle,
    window: WebviewWindow,
    command_id: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("permission_denied".into());
    }
    shell_jobs_ops::cancel(&runner(&app).0, &command_id);
    Ok(())
}

/// Read `jobs.json` after a restart and put every record back in one of its three states. Returns
/// the counts so the caller can log them; nothing here sends events — the watcher does, once.
pub fn resume(app: &AppHandle) {
    let shell = app.state::<ShellState>();
    let (adopted, finished, lost) = shell_jobs_ops::resume(&shell.0);
    let _ = (adopted, finished, lost);
}

/// Start the watcher that turns finished jobs into `shell-job-finished` events for the webview.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(WATCH_MS));
        let Some(shell) = app.try_state::<ShellState>() else {
            return;
        };
        let handle = app.clone();
        let notify: Arc<dyn Fn(&Job) -> bool + Send + Sync> = Arc::new(move |job: &Job| {
            handle
                .emit_to("main", "shell-job-finished", shell_jobs_ops::event(job))
                .is_ok()
        });
        shell_jobs_ops::settle_all(&shell.0, &notify);
    });
}

/// Where a job's log lives, for tests and for the docs' example paths.
#[allow(dead_code)]
pub fn log_path(app: &AppHandle, job_id: &str) -> Option<PathBuf> {
    let shell = app.try_state::<ShellState>()?;
    let state = shell.0.state.lock().ok()?;
    state.jobs.get(job_id).map(|job| job.log_path.clone())
}

// ---------------------------------------------------------------------------
// Terminal limits
// ---------------------------------------------------------------------------

/// How long a foreground `shell` waits before handing the command back as a job, 15 s.
pub const SHELL_FOREGROUND_MS: u64 = 15_000;

/// The same wait for `shell_job` `wait`. The tool's own words are "wait at most another 15 s".
pub const SHELL_WAIT_MS: u64 = SHELL_FOREGROUND_MS;

/// Bytes one result hands back to the model: the first 16 KiB and the last 48 KiB.
pub const SHELL_OUTPUT_BYTES: usize = 65_536;
pub const SHELL_OUTPUT_HEAD_BYTES: usize = 16 * 1024;

/// Bytes of the finished job's log put into the completion event, 16 KiB.
pub const SHELL_EVENT_TAIL_BYTES: usize = 16 * 1024;

/// Commands one device runs at once, across every connection, 4.
pub const SHELL_MAX_RUNNING: usize = 4;

/// Jobs kept in `jobs.json` after they finish, 50.
pub const SHELL_MAX_FINISHED_JOBS: usize = 50;

/// How long the restart check gives a killed process's wrapper to land its `.exit` file before it
/// calls the job lost.
pub const SHELL_EXIT_GRACE_MS: u64 = 100;

/// Longest command line accepted, in bytes.
pub const SHELL_COMMAND_BYTES: usize = 32_768;

/// Longest `workdir` accepted, in bytes, matching the device-path bound file tools use.
pub const SHELL_WORKDIR_BYTES: usize = 4_096;

/// Largest `stdin` write accepted in one `shell_job write`.
pub const SHELL_STDIN_BYTES: usize = SHELL_OUTPUT_BYTES;

/// Largest `shell_job log` page, in bytes.
pub const SHELL_LOG_BYTES: usize = SHELL_OUTPUT_BYTES;

/// Hard `timeoutMs` clamp (1 hour).
pub const SHELL_TIMEOUT_MAX_MS: u64 = 60 * 60 * 1000;

/// How long an elevated command's administrator prompt may stay unanswered before
/// `elevation_timeout` (must stay below the server's 90 s chat-idle watchdog).
pub const SHELL_ELEVATION_PROMPT_MS: u64 = 60_000;

/// Longest `justification` accepted by the device, in characters.
pub const SHELL_JUSTIFICATION_CHARS: usize = 300;

// ---------------------------------------------------------------------------
// Log output slicing & exit code helpers
// ---------------------------------------------------------------------------

/// Cut `bytes` to at most `max` at a UTF-8 character boundary: `from_end` keeps the tail, else the
/// head.
fn cut(bytes: &[u8], max: usize, from_end: bool) -> Vec<u8> {
    if bytes.len() <= max {
        return bytes.to_vec();
    }
    if from_end {
        let mut start = bytes.len() - max;
        while start < bytes.len() && (bytes[start] & 0xC0) == 0x80 {
            start += 1;
        }
        bytes[start..].to_vec()
    } else {
        let mut end = max;
        while end > 0 && (bytes[end] & 0xC0) == 0x80 {
            end -= 1;
        }
        bytes[..end].to_vec()
    }
}

fn clean_utf8(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace('\0', "")
}

/// The result's `output`: the whole log up to the cap, else its first 16 KiB and last 48 KiB.
pub fn bounded(log: &Path) -> (String, bool) {
    let bytes = std::fs::read(log).unwrap_or_default();
    if bytes.len() <= SHELL_OUTPUT_BYTES {
        return (clean_utf8(&bytes), false);
    }
    let head = cut(&bytes, SHELL_OUTPUT_HEAD_BYTES, false);
    let tail = cut(&bytes, SHELL_OUTPUT_BYTES - SHELL_OUTPUT_HEAD_BYTES, true);
    let mut body = head;
    body.extend_from_slice(&tail);
    (clean_utf8(&body), true)
}

/// The completion event's tail, capped at `SHELL_EVENT_TAIL_BYTES`.
pub fn tail(log: &Path, max: usize) -> String {
    let bytes = std::fs::read(log).unwrap_or_default();
    clean_utf8(&cut(&bytes, max, true))
}

/// One page of a log at an absolute byte offset, up to [`SHELL_LOG_BYTES`].
pub fn page(log: &Path, offset: u64) -> Result<(String, u64, u64, bool), &'static str> {
    let mut file = std::fs::File::open(log).map_err(|_| "output_unavailable")?;
    let length = file.metadata().map_err(|_| "output_unavailable")?.len();
    let start = offset.min(length);
    file.seek(SeekFrom::Start(start))
        .map_err(|_| "output_unavailable")?;
    let mut bytes = Vec::with_capacity(SHELL_LOG_BYTES);
    (&mut file)
        .take(SHELL_LOG_BYTES as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "output_unavailable")?;
    let next = start + bytes.len() as u64;
    Ok((clean_utf8(&bytes), start, next, false))
}

/// The wrapper's recorded exit code. Absent until the wrapper has written it.
pub fn exit_code(path: &Path) -> Option<i64> {
    let text = std::fs::read_to_string(path).ok()?;
    text.trim().parse().ok()
}

#[cfg(test)]
mod tests {
    use super::{bounded, page, tail};

    #[test]
    fn shell_output_helpers_strip_nul_and_preserve_utf8() {
        let dir = std::env::temp_dir().join(format!("yonder-shell-nul-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let log = dir.join("out.log");
        std::fs::write(&log, b"h\x00e\x00llo \xe4\xb8\xad\xe6\x96\x87\x00\n").unwrap();

        assert_eq!(bounded(&log), ("hello 中文\n".to_string(), false));
        assert_eq!(tail(&log, 64), "hello 中文\n".to_string());
        let (text, start, next, truncated) = page(&log, 0).unwrap();
        assert_eq!(text, "hello 中文\n");
        assert_eq!(start, 0);
        assert_eq!(next, 16);
        assert!(!truncated);

        let _ = std::fs::remove_dir_all(&dir);
    }
}