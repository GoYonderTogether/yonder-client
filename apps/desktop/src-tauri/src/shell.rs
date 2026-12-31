//! Tauri commands for the terminal connector: `shell_execute`, the runner's restart check, and the
//! background watcher that tells the webview a job finished.
//!
//! Authorization is checked here against the device's own grant store, not only on the server: a
//! command must name a `computer-control` connection whose grant carries `terminal: true`, be for
//! the current owner/device/session, and not have expired. The same checks `local_files_execute`
//! makes, because a device command must never trust its sender (TOOLS-V3 §4).
//!
//! The watcher emits only identifiers. The main window fetches the report with
//! its active grant and acknowledges it after the server confirms delivery.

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

/// One runner per app process. Job access is scoped to the originating grant.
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
    let revision = command["revision"].as_u64().unwrap_or(1);
    let runner = runner(&app).0.clone();
    let work = {
        let runner = runner.clone();
        let operation = operation.clone();
        let connection_id = connection_id.clone();
        let command_id = id.clone();
        let cancelled = cancelled.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if operation == "shell" {
                shell_runner::start(&runner, &connection_id, revision, &command_id, &args, &cancelled, expires)
            } else {
                let action = args.get("action").and_then(Value::as_str).ok_or("path_invalid")?;
                shell_jobs_ops::job(&runner, &connection_id, revision, action, &args, &cancelled, expires)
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
/// the counts so the caller can log them; nothing here sends events — the watcher does until acknowledged.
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
            let state = handle.state::<LocalFilesState>();
            let Ok(store) = state.try_lock() else { return false };
            if !store.loaded { return false; }
            let Some(grant) = store.grants.iter().find(|g| g.connection_id == job.connection_id) else {
                return true;
            };
            if job.revision == 0 || job.revision != grant.revision || !grant.capabilities.terminal {
                return true;
            }
            if store.context.as_ref().is_some_and(|ctx| grant.matches(ctx)) && store.allowed.contains(&job.connection_id) {
                drop(store);
                let _ = handle.emit_to("main", "shell-job-finished", json!({
                    "jobId": job.id, "connectionId": job.connection_id, "revision": job.revision,
                }));
            }
            false
        });
        shell_jobs_ops::settle_all(&shell.0, &notify);
    });
}

#[tauri::command]
pub async fn shell_job_notice(
    app: AppHandle, window: WebviewWindow, context: Context, connection_id: String,
    job_id: String, revision: u64, delivered: Option<bool>,
) -> Result<Value, String> {
    if window.label() != "main" { return Err("permission_denied".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<LocalFilesState>();
        let grant = state.lock().map_err(|_| "read_failed")?.grant_for(&context, &connection_id)?;
        if grant.connector_id != "computer-control" || !grant.capabilities.terminal || grant.revision != revision {
            return Err("permission_denied".into());
        }
        shell_jobs_ops::notice(&runner(&app).0, &job_id, &connection_id, revision, delivered)
    }).await.map_err(|_| "read_failed".to_string())?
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

fn clean_utf8(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace('\0', "")
}

// Defer only a trailing partial character. Invalid bytes inside the log are still
// replaced, and absolute offsets always count the original bytes.
fn complete_prefix(bytes: &[u8]) -> &[u8] {
    for i in bytes.len().saturating_sub(3)..bytes.len() {
        if let Err(error) = std::str::from_utf8(&bytes[i..]) {
            if error.error_len().is_none() {
                return &bytes[..i + error.valid_up_to()];
            }
        }
    }
    bytes
}

/// Read both ends from one open file at its original length, even while the job appends.
fn log_output(
    log: &Path,
    max: usize,
    head: usize,
    running: bool,
) -> std::io::Result<(String, bool)> {
    let file = std::fs::File::open(log)?;
    let length = file.metadata()?.len();
    let bytes = read_window(file, length, max, head)?;
    let complete = if running {
        complete_prefix(&bytes)
    } else {
        &bytes
    };
    let mut text = clean_utf8(complete);
    // Replacement characters in binary data may exceed the protocol's byte limit.
    if text.len() > max {
        if head == 0 {
            text.drain(..text.ceil_char_boundary(text.len() - max));
        } else {
            text.truncate(text.floor_char_boundary(max));
        }
        return Ok((text, true));
    }
    Ok((text, length > max as u64 || complete.len() < bytes.len()))
}

fn read_window(
    mut file: impl Read + Seek,
    length: u64,
    max: usize,
    head: usize,
) -> std::io::Result<Vec<u8>> {
    let mut bytes = vec![0; length.min(max as u64) as usize];
    if length <= max as u64 {
        file.read_exact(&mut bytes)?;
        return Ok(bytes);
    }

    let mut end = head;
    if head > 0 {
        // Probe one byte past the cut to detect a split UTF-8 character.
        file.read_exact(&mut bytes[..=head])?;
        while end > 0 && (bytes[end] & 0xC0) == 0x80 {
            end -= 1;
        }
    }
    file.seek(SeekFrom::Start(length - (max - head) as u64))?;
    file.read_exact(&mut bytes[head..])?;
    let mut start = head;
    while start < max && (bytes[start] & 0xC0) == 0x80 {
        start += 1;
    }
    bytes.drain(end..start);
    Ok(bytes)
}

/// The result's `output`: the whole log up to the cap, else its first 16 KiB and last 48 KiB.
pub fn bounded(log: &Path, running: bool) -> (String, bool) {
    log_output(log, SHELL_OUTPUT_BYTES, SHELL_OUTPUT_HEAD_BYTES, running).unwrap_or_default()
}

/// The completion event's tail, capped at `SHELL_EVENT_TAIL_BYTES`.
pub fn tail(log: &Path, max: usize) -> String {
    log_output(log, max, 0, false).unwrap_or_default().0
}

/// One page of a log at an absolute byte offset, up to [`SHELL_LOG_BYTES`].
pub fn page(
    log: &Path,
    offset: u64,
    running: bool,
) -> Result<(String, u64, u64, bool), &'static str> {
    let mut file = std::fs::File::open(log).map_err(|_| "output_unavailable")?;
    let length = file.metadata().map_err(|_| "output_unavailable")?.len();
    let start = offset.min(length);
    file.seek(SeekFrom::Start(start))
        .map_err(|_| "output_unavailable")?;
    let available = length - start;
    let mut buf = vec![0; available.min(SHELL_LOG_BYTES as u64) as usize];
    file.read_exact(&mut buf)
        .map_err(|_| "output_unavailable")?;
    let mut bytes = if running || available > SHELL_LOG_BYTES as u64 {
        complete_prefix(&buf)
    } else {
        &buf
    };
    let mut output = clean_utf8(bytes);
    if output.len() > SHELL_LOG_BYTES {
        bytes = complete_prefix(&bytes[..SHELL_LOG_BYTES / 3]);
        output = clean_utf8(bytes);
    }
    let next = start + bytes.len() as u64;
    Ok((output, start, next, next < length))
}

/// The wrapper's recorded exit code. Absent until the wrapper has written it.
pub fn exit_code(path: &Path) -> Option<i64> {
    let text = std::fs::read_to_string(path).ok()?;
    text.trim().parse().ok()
}

#[cfg(test)]
mod tests {
    use super::{
        bounded, clean_utf8, page, read_window, tail, SHELL_EVENT_TAIL_BYTES, SHELL_OUTPUT_BYTES,
        SHELL_OUTPUT_HEAD_BYTES,
    };
    use std::io::{Cursor, Read, Seek, SeekFrom, Write};

    #[test]
    fn log_window_skips_split_characters_only_at_cuts() {
        let log = b"ab\xe4\xb8\xad---\xe6\x96\x87c\0d\xff";
        let length = log.len() as u64;
        let both = read_window(Cursor::new(log), length, 9, 3).unwrap();
        assert_eq!(clean_utf8(&both), "abcd�");
        let suffix = read_window(Cursor::new(log), length, 6, 0).unwrap();
        assert_eq!(clean_utf8(&suffix), "cd�");
        let exact = read_window(Cursor::new(&log[9..]), 6, 6, 0).unwrap();
        assert_eq!(clean_utf8(&exact), "��cd�");
    }

    #[test]
    fn log_window_limits_io_and_sticks_to_the_snapshot_across_short_reads() {
        struct Chunks<'a>(Cursor<&'a [u8]>, usize);
        impl Read for Chunks<'_> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                let limit = buf.len().min(137);
                let n = self.0.read(&mut buf[..limit])?;
                self.1 += n;
                Ok(n)
            }
        }
        impl Seek for Chunks<'_> {
            fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
                self.0.seek(pos)
            }
        }

        let mut bytes = vec![b'x'; 2 * 1024 * 1024];
        let length = bytes.len() as u64;
        bytes.extend_from_slice(b"appended");
        for (max, head) in [
            (SHELL_OUTPUT_BYTES, SHELL_OUTPUT_HEAD_BYTES),
            (SHELL_EVENT_TAIL_BYTES, 0),
        ] {
            let mut file = Chunks(Cursor::new(bytes.as_slice()), 0);
            let result = read_window(&mut file, length, max, head).unwrap();
            assert_eq!(result, vec![b'x'; max]);
            assert_eq!(file.1, max + usize::from(head > 0));
        }
        let short = read_window(Cursor::new(b"short"), length, 8, 2).unwrap_err();
        assert_eq!(short.kind(), std::io::ErrorKind::UnexpectedEof);
    }

    #[test]
    fn sparse_log_keeps_byte_offsets_and_skips_the_middle() {
        let log = std::env::temp_dir().join(format!("yonder-shell-sparse-{}", std::process::id()));
        let mut file = std::fs::File::create_new(&log).unwrap();
        file.write_all(b"first").unwrap();
        file.seek(SeekFrom::Start(SHELL_OUTPUT_BYTES as u64))
            .unwrap();
        file.write_all(b"middle").unwrap();
        // Exercise offsets above 4 GiB on sparse filesystems.
        let offset = if cfg!(unix) {
            (1u64 << 32) + 17
        } else {
            1 << 20
        };
        file.seek(SeekFrom::Start(offset)).unwrap();
        file.write_all(b"last").unwrap();
        drop(file);

        assert_eq!(bounded(&log, false), ("firstlast".into(), true));
        assert_eq!(tail(&log, SHELL_EVENT_TAIL_BYTES), "last");
        assert_eq!(tail(&log, 0), "");
        assert_eq!(
            page(&log, offset, false).unwrap(),
            ("last".into(), offset, offset + 4, false)
        );
        assert_eq!(std::fs::metadata(&log).unwrap().len(), offset + 4);
        std::fs::remove_file(&log).unwrap();
        assert_eq!(bounded(&log, false), (String::new(), false));
        assert_eq!(tail(&log, SHELL_EVENT_TAIL_BYTES), "");
    }

    #[test]
    fn byte_pages_reassemble_chinese_and_emoji_and_wait_for_live_bytes() {
        let log = std::env::temp_dir().join(format!("yonder-page-{}", std::process::id()));
        for text in ["界".repeat(30_000), "界😀".repeat(30_000)] {
            std::fs::write(&log, &text).unwrap();
            let mut full = String::new();
            let mut cursor = 0;
            loop {
                let (part, start, next, more) = page(&log, cursor, false).unwrap();
                assert_eq!(start, cursor);
                assert!(next > start);
                assert_eq!(next - start, part.len() as u64);
                assert_eq!(more, next < text.len() as u64);
                full.push_str(&part);
                cursor = next;
                if !more {
                    break;
                }
            }
            assert_eq!(full, text);
        }
        std::fs::write(&log, b"a\xf0\x9f").unwrap();
        assert_eq!(bounded(&log, true), ("a".into(), true));
        assert_eq!(page(&log, 0, true).unwrap(), ("a".into(), 0, 1, true));
        std::fs::write(&log, "a😀").unwrap();
        assert_eq!(page(&log, 1, false).unwrap(), ("😀".into(), 1, 5, false));
        std::fs::write(&log, vec![0xff; SHELL_OUTPUT_BYTES]).unwrap();
        assert!(bounded(&log, false).0.len() <= SHELL_OUTPUT_BYTES);
        assert!(tail(&log, 64).len() <= 64);
        let (binary, _, next, more) = page(&log, 0, false).unwrap();
        assert!(more && next > 0 && binary.len() <= SHELL_OUTPUT_BYTES);
        std::fs::remove_file(log).unwrap();
    }

    #[test]
    fn shell_output_helpers_strip_nul_and_preserve_utf8() {
        let dir = std::env::temp_dir().join(format!("yonder-shell-nul-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let log = dir.join("out.log");
        std::fs::write(&log, b"h\x00e\x00llo \xe4\xb8\xad\xe6\x96\x87\x00\n").unwrap();

        assert_eq!(bounded(&log, false), ("hello 中文\n".to_string(), false));
        assert_eq!(tail(&log, 64), "hello 中文\n".to_string());
        let (text, start, next, truncated) = page(&log, 0, false).unwrap();
        assert_eq!(text, "hello 中文\n");
        assert_eq!(start, 0);
        assert_eq!(next, 16);
        assert!(!truncated);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
