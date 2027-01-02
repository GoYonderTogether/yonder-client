//! Running one custom connector package's entry on this device (20261128-people-archive 03 §4).
//!
//! A call arrives as `connector.custom.call`; this module starts the package's entry **without a
//! shell** — `Command::new(entry)`, so only a real executable (a binary or a shebang script) runs —
//! with `{tool, args}` as one JSON object on stdin, the package directory as the working directory,
//! and a minimal environment. stdout must be one JSON object or a fixed refusal comes back.
//!
//! Every limit here is a device-side backstop that names what it protects:
//! * the result is 64 KiB after serialization — one result must not eat a whole run of the owner's
//!   context (03b). Over the bound the value is `{truncated: true, text}` and the text is shrunk
//!   until the wrapper itself fits;
//! * a cancel flag ends the call at once and kills the entry's process group, not just the entry:
//!   a compile the package started must not outlive its caller;
//! * the fallback deadline is 30 minutes, the same `COMMAND_BACKSTOP_MS` the server gives a device
//!   command. It protects against a caller whose cancel signal never arrives (a socket lost
//!   mid-call); the server's `expiresAt` normally ends the call first, and a call arriving after it
//!   never starts.
//!
//! Nothing here logs the package's arguments or output, so a package that keeps a credential in its
//! own files cannot leak it through this module.

use crate::custom_connector_store::{self, Cursors};
use crate::custom_connectors::{self, Manifest};
use serde_json::{json, Map, Value};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Serialized-result bound, the protocol's own `CUSTOM_CALL_RESULT_MAX_BYTES`.
pub const RESULT_MAX_BYTES: usize = 64 * 1024;
/// Event body excerpt, in characters, matching the server's cut (03b: 2000).
pub const EVENT_BODY_MAX: usize = 2000;
/// Complete text is byte-limited independently of the short display excerpt.
pub const RECORD_TEXT_MAX_BYTES: usize = 48 * 1024;
/// The slowest a package may be polled; below this it would drag the device down (03b).
pub const POLL_MIN_SECONDS: u64 = 30;
/// One batch's cap, the server's own `CUSTOM_EVENT_BATCH_MAX`.
pub const EVENT_BATCH_MAX: usize = 100;
/// A call's fallback deadline: `COMMAND_BACKSTOP_MS`, 30 minutes of wall clock.
pub const CALL_BACKSTOP_MS: u64 = 30 * 60_000;
/// A poll holds no owner request open, so it is cut shorter than a call; a package that hangs must
/// not stack polls behind itself on the same entry.
pub const POLL_TIMEOUT_MS: u64 = 2 * 60_000;
const MAX_STDIN_BYTES: usize = 256 * 1024;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(u64::MAX)
}

/// One entry run's outcome; `error` is always one of this module's fixed codes.
pub struct Outcome {
    pub stdout: Option<Vec<u8>>,
    pub error: Option<String>,
}

impl Outcome {
    fn fail(code: &str) -> Outcome {
        Outcome { stdout: None, error: Some(code.into()) }
    }
}

/// The environment an entry gets: its own directory is `cwd`, and these four are all it can read.
/// `PATH` is what a shebang's `env` lookup needs; `HOME` and `TMPDIR` are where a package may keep
/// its own files; `LANG` keeps text output in one encoding. Everything else the owner's shell holds
/// (tokens, proxies, editor paths) is withheld by `env_clear`.
fn environment() -> Vec<(String, String)> {
    let mut env = Vec::new();
    for name in ["PATH", "HOME", "TMPDIR"] {
        if let Some(text) = std::env::var_os(name).and_then(|value| value.to_str().map(str::to_owned)) {
            env.push((name.to_string(), text));
        }
    }
    if !env.iter().any(|(name, _)| name == "PATH") {
        env.push(("PATH".into(), "/usr/local/bin:/usr/bin:/bin".into()));
    }
    env.push(("LANG".into(), "C.UTF-8".into()));
    env
}

/// Start the entry, hand it `input` as JSON on stdin, and collect stdout until it exits, the cancel
/// flag is set, or `deadline_ms` passes.
pub fn execute(entry: &Path, workdir: &Path, input: &Value, cancelled: &AtomicBool, deadline_ms: u64) -> Outcome {
    let payload = match serde_json::to_vec(input) {
        Ok(bytes) if bytes.len() <= MAX_STDIN_BYTES => bytes,
        _ => return Outcome::fail("invalid_arguments"),
    };
    #[cfg(windows)]
    let (mut command, extra_env) = {
        let rt_layout = crate::env_paths::runtime_root().map(crate::env_paths::Layout::new);
        let plans = rt_layout
            .as_ref()
            .zip(crate::env_manifest::platform_key())
            .map(|(layout, platform)| {
                let manifest = crate::env_manifest::Manifest::embedded();
                let env = crate::env_store::EnvJson::read(layout);
                crate::env_shims::plans(layout, &manifest, platform, &env)
            })
            .unwrap_or_default();
        let target_of = |name: &str| {
            plans
                .iter()
                .find(|p| p.name == name && p.script.is_none())
                .map(|p| p.target.clone())
        };
        let rt_python = target_of("python3").or_else(|| target_of("python"));
        let rt_node = target_of("node");
        let ps = crate::windows_process::resolve_powershell();
        let (program, args) = crate::windows_process::resolve_connector_entry_windows(
            entry,
            rt_python.as_deref(),
            rt_node.as_deref(),
            &ps,
        );
        let mut cmd = Command::new(program);
        cmd.args(args);
        let env = crate::windows_process::custom_connector_env_windows(
            |name| std::env::var(name).ok(),
            rt_layout.as_ref().map(|l| l.bin()).as_deref(),
        );
        (cmd, env)
    };
    #[cfg(not(windows))]
    let (mut command, extra_env) = (Command::new(entry), environment());
    command
        .current_dir(workdir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env_clear();
    for (name, value) in extra_env {
        command.env(name, value);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // The entry's own process group, so a cancel kills it and everything it started — the same
        // rule the terminal runner uses for a shell command.
        command.process_group(0);
    }
    let mut child = match crate::windows_process::spawn_hidden_in_job(&mut command) {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => return Outcome::fail("entry_not_executable"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Outcome::fail("entry_missing"),
        Err(_) => return Outcome::fail("entry_unavailable"),
    };
    if let Some(mut stdin) = child.stdin.take() {
        // A package that never reads its input must not fail the call when the pipe closes on it.
        let _ = stdin.write_all(&payload);
        let _ = stdin.flush();
    }
    // stdout is drained on its own thread: a package may write more than a pipe buffer, and a list
    // — not one write — is what is bounded, so the pipe never blocks the entry.
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || -> Vec<u8> {
        let mut collected = Vec::new();
        if let Some(mut stdout) = stdout {
            let mut buffer = [0u8; 8192];
            while let Ok(read) = stdout.read(&mut buffer) {
                if read == 0 {
                    break;
                }
                // The bound plus one byte: the extra byte is what says the output was cut.
                let room = RESULT_MAX_BYTES + 1 - collected.len();
                if room > 0 {
                    collected.extend_from_slice(&buffer[..read.min(room)]);
                }
            }
        }
        collected
    });
    let mut timed_out = false;
    loop {
        if cancelled.load(Ordering::SeqCst) {
            crate::shell_process::kill_tree(&mut child);
            let _ = reader.join();
            return Outcome::fail("cancelled");
        }
        if now_ms() >= deadline_ms {
            timed_out = true;
            crate::shell_process::kill_tree(&mut child);
            break;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() && input.get("recordFormat").is_some() {
                    let _ = reader.join();
                    return Outcome::fail("poll_failed");
                }
                break;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => {
                crate::shell_process::kill_tree(&mut child);
                let _ = reader.join();
                return Outcome::fail("operation_failed");
            }
        }
    }
    let bytes = reader.join().unwrap_or_default();
    if timed_out {
        return Outcome::fail("timeout");
    }
    Outcome { stdout: Some(bytes), error: None }
}

/// One JSON object from stdout, or the reason there is none. Over the bound, the value is a
/// `{truncated: true, text}` preview that itself serializes within the bound.
pub fn parse_result(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() <= RESULT_MAX_BYTES {
        let text = std::str::from_utf8(bytes).map_err(|_| "invalid_result".to_string())?;
        let value: Value = serde_json::from_str(text).map_err(|_| "invalid_result".to_string())?;
        return if value.is_object() { Ok(value) } else { Err("invalid_result".into()) };
    }
    // The head of the output, cut on a character boundary, then shrunk until the wrapper fits:
    // JSON escaping can make a byte cost more than a byte, so the serialized size is the one to
    // trust, not the source length.
    let mut chars: Vec<char> = String::from_utf8_lossy(&bytes[..RESULT_MAX_BYTES]).chars().collect();
    loop {
        let value = json!({ "truncated": true, "text": chars.iter().collect::<String>() });
        match serde_json::to_vec(&value) {
            Ok(serialized) if serialized.len() <= RESULT_MAX_BYTES => return Ok(value),
            Ok(_) if chars.len() > 1 => {
                let next = chars.len() * 3 / 4;
                chars.truncate(next);
            }
            Ok(_) => return Ok(json!({ "truncated": true, "text": "" })),
            Err(_) => return Err("invalid_result".into()),
        }
    }
}

// Keep only the preset's declared fields on the device boundary. Never forward a
// local path or a remote URL as an avatar or thumbnail.
fn record_context(value: &Value, preset: &str) -> Result<(), String> {
    let object = value.as_object().ok_or("invalid_record_context")?;
    let (required, optional): (&[&str], &[&str]) = match preset {
        "message" => (&["thread"], &["sender"]),
        "group" | "direct" => (&["thread", "sender"], &[]),
        "assistant" => (&["thread", "role"], &["sender"]),
        "link" => (&["link"], &["thread", "sender"]),
        "feed" => (&["sender"], &["thread", "link"]),
        _ => return Err("invalid_record_preset".into()),
    };
    if value["preset"] != preset || required.iter().any(|key| !object.contains_key(*key))
        || object.keys().any(|key| key != "preset" && !required.contains(&key.as_str()) && !optional.contains(&key.as_str()))
    {
        return Err("invalid_record_context".into());
    }
    let label = |value: &Value| value.as_str().is_some_and(|text| {
        !text.is_empty() && text.trim() == text && text.chars().count() <= 200 && !text.chars().any(char::is_control)
    });
    let image = |value: Option<&Value>| value.is_none_or(|v| {
        if let Some(obj) = v.as_object() {
            use base64::{engine::general_purpose::STANDARD, Engine};
            let Some(encoded) = v["base64"].as_str() else {return false};
            let Ok(bytes) = STANDARD.decode(encoded) else {return false};
            return obj.len() == 2 && bytes.len() <= 32 * 1024 && match v["mimeType"].as_str() {
                Some("image/jpeg") => bytes.starts_with(&[255, 216, 255]),
                Some("image/png") => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
                Some("image/webp") => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..]),
                _ => false,
            };
        }
        v.as_str().and_then(|s| s.strip_prefix("att_")).is_some_and(|id| {
            id.len() == 26 && id.bytes().all(|byte| b"0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(&byte))
        })
    });
    for identity in ["thread", "sender"].iter().filter_map(|key| object.get(*key)) {
        if !identity.as_object().is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "id" | "name" | "avatar")))
            || !identity["id"].as_str().is_some_and(|id| {
                !id.is_empty() && id.len() <= 200 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
            })
            || !label(&identity["name"]) || !image(identity.get("avatar"))
        {
            return Err("invalid_record_identity".into());
        }
    }
    if let Some(role) = object.get("role") {
        if !matches!(role.as_str(), Some("user" | "assistant" | "tool" | "system")) {
            return Err("invalid_record_role".into());
        }
    }
    if let Some(link) = object.get("link") {
        if !link.as_object().is_some_and(|o| o.keys().all(|k| matches!(k.as_str(), "url" | "title" | "image" | "views")))
            || !label(&link["title"]) || !image(link.get("image"))
            || !link["url"].as_str().is_some_and(|raw| {
                raw.starts_with("https://") && tauri::Url::parse(raw).is_ok_and(|url| {
                    url.has_host() && url.username().is_empty() && url.password().is_none()
                })
            })
            || !link.get("views").is_none_or(|v| v.as_u64().is_some_and(|n| n <= 9_007_199_254_740_991))
        {
            return Err("invalid_record_link".into());
        }
    }
    Ok(())
}

/// Validate one poll's output and cut it to what the server accepts (03b): at most 100 events, each
/// body excerpt at most 2000 characters, participants and conversation bounded the way the server
/// bounds them. Anything malformed is refused whole, so nothing half-written is ever sent.
pub fn poll_output(value: &Value, manifest: &Manifest) -> Result<Value, String> {
    let object = value.as_object().ok_or("invalid_result")?;
    let events = object.get("events").and_then(Value::as_array).ok_or("invalid_result")?;
    if events.len() > EVENT_BATCH_MAX {
        return Err("batch_too_large".into());
    }
    let cursor = match object.get("cursor") {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) if text.len() <= 512 => Some(text.clone()),
        Some(_) => return Err("invalid_result".into()),
    };
    let records = events.iter().any(|event| event.get("record").is_some());
    if records && cursor.as_deref().is_none_or(|next| next.trim().is_empty()) {
        return Err("invalid_record_cursor".into());
    }
    let declared: Vec<&String> = manifest.events.keys().collect();
    let mut rows = Vec::with_capacity(events.len());
    for event in events {
        let row = event.as_object().ok_or("invalid_result")?;
        let text = |key: &str| row.get(key).and_then(Value::as_str);
        let source_id = text("sourceId")
            .map(str::trim)
            .filter(|value| !value.is_empty() && value.len() <= 200);
        let occurred_at = text("occurredAt").filter(|value| value.len() <= 64);
        let (Some(source_id), Some(occurred_at)) = (source_id, occurred_at) else {
            return Err("invalid_result".into());
        };
        let kind = match text("type") {
            Some(kind) if declared.iter().any(|item| item.as_str() == kind) => Some(kind.to_string()),
            Some(_) => return Err("event_type_unknown".into()),
            None if declared.len() == 1 => Some(declared[0].clone()),
            None => return Err("event_type_required".into()),
        };
        let mut out = Map::new();
        out.insert("sourceId".into(), json!(source_id));
        out.insert("occurredAt".into(), json!(occurred_at));
        out.insert(
            "title".into(),
            json!(text("title").unwrap_or("").trim().chars().take(500).collect::<String>()),
        );
        out.insert(
            "body".into(),
            json!(text("body").unwrap_or("").chars().take(EVENT_BODY_MAX).collect::<String>()),
        );
        let spec = &manifest.events[kind.as_deref().ok_or("event_type_required")?];
        if (spec["recordFormat"] == "text") != records {
            return Err("record_format_mismatch".into());
        }
        crate::custom_connectors::record_fields::copy_checked(row, spec, &mut out)?;
        match (spec.get("preset"), row.get("context")) {
            (None, None) => {}
            (Some(Value::String(preset)), Some(context)) if records => {
                record_context(context, preset)?;
                if let (Some(id), Some(conversation)) = (context["thread"]["id"].as_str(), text("conversation")) {
                    if conversation.strip_prefix("thread:") != Some(id) {
                        return Err("invalid_record_identity".into());
                    }
                }
                if context.get("thread").is_none() && row.contains_key("conversation") {
                    return Err("invalid_record_identity".into());
                }
                if preset == "assistant" && text("direction") == Some("mine") && context["role"] != "user" {
                    return Err("invalid_record_role".into());
                }
                out.insert("context".into(), context.clone());
            }
            _ => return Err("invalid_record_context".into()),
        }
        if records {
            if manifest.poll.is_none() || spec["visibility"] != "private" {
                return Err("invalid_record_visibility".into());
            }
            // A record's source and conversation keys must survive the round trip exactly.
            if text("sourceId") != Some(source_id) || source_id.contains('\0') {
                return Err("invalid_record_identity".into());
            }
            if row.contains_key("conversation") && text("conversation").is_none_or(|id| {
                id.trim().is_empty() || id.contains('\0') || id.encode_utf16().count() > 500
            }) {
                return Err("invalid_record_identity".into());
            }
            let record = row.get("record").ok_or("mixed_record_batch")?;
            let text = record["text"].as_str().ok_or("invalid_record")?;
            if record["kind"] != "text" || text.trim().is_empty() || text.contains('\0') || text.len() > RECORD_TEXT_MAX_BYTES {
                return Err("invalid_record".into());
            }
            out.insert("record".into(), json!({ "kind": "text", "text": text }));
        }
        if let Some(kind) = kind {
            out.insert("type".into(), json!(kind));
        }
        let participants = row
            .get("participants")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .take(64)
                    .filter_map(Value::as_str)
                    .map(|name| name.chars().take(200).collect::<String>())
                    .collect::<Vec<_>>()
            })
            .filter(|list| !list.is_empty());
        if let Some(list) = participants {
            out.insert("participants".into(), json!(list));
        }
        if let Some(conversation) = text("conversation") {
            out.insert(
                "conversation".into(),
                json!(conversation.chars().take(500).collect::<String>()),
            );
        }
        if let Some(direction) =
            text("direction").filter(|value| matches!(*value, "mine" | "others" | "unknown"))
        {
            out.insert("direction".into(), json!(direction));
        }
        rows.push(Value::Object(out));
    }
    Ok(json!({ "events": rows, "cursor": cursor }))
}

/// The deadline a call runs to: the sooner of the server's `expiresAt` and the 30-minute backstop.
pub fn call_deadline(expires_ms: u64, now: u64) -> u64 {
    expires_ms.min(now.saturating_add(CALL_BACKSTOP_MS))
}

/// Run one call's entry. The caller has already checked the grant, the package and the tool name.
pub fn run_call(
    package: &custom_connectors::Package,
    tool: &str,
    args: &Map<String, Value>,
    cancelled: &AtomicBool,
    expires_ms: u64,
) -> Outcome {
    let input = json!({ "tool": tool, "args": args });
    execute(
        &package.entry,
        &package.root,
        &input,
        cancelled,
        call_deadline(expires_ms, now_ms()),
    )
}

/// Only typed coverage facts may leave the device. Cursor contents and the raw status stay local.
#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PollProgress {
    #[serde(skip_serializing_if = "Option::is_none")]
    source_synced_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_failed_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_pending: Option<bool>,
}

impl PollProgress {
    fn read(value: &Value) -> Self {
        let at = value["lastSyncAt"].as_u64().filter(|at| *at > 0 && *at <= now_ms() / 1000);
        let ok = value["lastSyncOk"].as_bool();
        Self {
            source_synced_at: at.filter(|_| ok == Some(true)),
            source_failed_at: at.filter(|_| ok == Some(false)),
            history_pending: value["historyPending"].as_bool(),
        }
    }
}

#[derive(Debug)]
pub struct PollPage {
    pub events: Value,
    pub next: Option<String>,
    pub truncated: bool,
    pub progress: PollProgress,
}

/// Poll a package once: run its manifest poll tool with `{tool, args: {cursor}}`, then return the
/// cut event list and the cursor this batch would advance to. The caller keeps the returned cursor
/// as pending and commits it only when the server acknowledges the batch (03b).
pub fn poll(
    package: &custom_connectors::Package,
    cursors: &Cursors,
    connection_id: &str,
    cancelled: &AtomicBool,
) -> Result<PollPage, String> {
    let poll = package.manifest.poll.as_ref().ok_or("poll_not_declared")?;
    if poll.every_seconds < POLL_MIN_SECONDS {
        return Err("poll_interval_invalid".into());
    }
    if package
        .manifest
        .tool(&poll.tool)
        .is_none_or(|tool| tool.mode != "query")
    {
        return Err("poll_not_declared".into());
    }
    let cursor = custom_connector_store::cursor_of(cursors, connection_id);
    // A record-producing entry must refuse older hosts lacking this capability.
    let mut input = json!({ "tool": poll.tool, "args": { "cursor": cursor } });
    let archive = package.manifest.events.values().any(|spec| spec["recordFormat"] == "text");
    if archive {
        input["recordFormat"] = json!("text");
    }
    let outcome = execute(&package.entry, &package.root, &input, cancelled, now_ms() + POLL_TIMEOUT_MS);
    if let Some(error) = outcome.error {
        return Err(error);
    }
    let bytes = outcome.stdout.unwrap_or_default();
    if bytes.len() > RESULT_MAX_BYTES {
        return Err("batch_too_large".into());
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid_result".to_string())?;
    if value.get("error").is_some_and(|error| !error.is_null()) {
        return Err("poll_failed".into());
    }
    let cut = poll_output(&value, &package.manifest)?;
    let next = cut.get("cursor").and_then(Value::as_str).map(str::to_owned);
    let records = cut["events"][0].get("record").is_some();
    if archive && cut["events"].as_array().is_some_and(Vec::is_empty)
        && (next.as_deref().is_some_and(|next| next != cursor) || value["truncated"] == true)
    {
        return Err("invalid_record_cursor".into());
    }
    if records && next.as_deref() == Some(cursor.as_str()) {
        return Err("invalid_record_cursor".into());
    }
    Ok(PollPage {
        events: cut["events"].clone(),
        next,
        truncated: records && value["truncated"] == true,
        progress: PollProgress::read(&value),
    })
}
#[test]
fn poll_progress_never_derives_history_or_success_from_a_cursor_or_sample() {
    for (input, expected) in [
        (json!({"lastSyncAt": 100, "hasMore": true, "truncated": true}), json!({})),
        (json!({"lastSyncAt": 100, "lastSyncOk": false}), json!({"sourceFailedAt": 100})),
        (json!({"lastSyncAt": 100, "lastSyncOk": true, "historyPending": false, "private": "local"}),
         json!({"sourceSyncedAt": 100, "historyPending": false})),
        (json!({"lastSyncAt": now_ms(), "lastSyncOk": true, "historyPending": "false"}), json!({})),
    ] {
        assert_eq!(serde_json::to_value(PollProgress::read(&input)).unwrap(), expected);
    }
}
