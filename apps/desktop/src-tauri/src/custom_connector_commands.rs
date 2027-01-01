//! The native commands a Bot-written connector package runs through (20261128-people-archive 03).
//!
//! Every command is main-window only and runs its file work off the IPC thread:
//!
//! * `custom_connector_confirm` — the owner's tap on the card, on this device. Reads the package at
//!   `<app data>/Yonder/connectors/<slug>/`, checks its entry hashes to the value the card showed,
//!   writes the local grant, and reports `connector.custom.ready`.
//! * `custom_connector_execute` / `custom_connector_cancel` — one call, and its cancel flag.
//! * `custom_connector_poll` — which of this session's connections poll, and at what interval.
//! * `custom_connector_collect` — one poll, driven by the webview at the manifest's interval.
//! * `custom_connector_ack` — the server wrote an event batch, so its cursor can move.
//!
//! The commands hold no timer of their own. The webview knows when a poll is due and asks for one
//! at a time, so each native command stays bounded and testable, and `poll.everySeconds` is read in
//! one place: the manifest.

use crate::custom_connector_runner;
use crate::custom_connector_store::{self, Cursors, Grant};
use crate::custom_connectors::{self, main_window, parse_iso_ms, CustomConnectorState, Package};
use crate::local_files_store::Context;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// The answer to one call, serialized on the realtime wire with the protocol's own field names.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallReply {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

impl CallReply {
    fn ok(result: Value) -> CallReply {
        CallReply { ok: true, result: Some(result), error: None }
    }
    pub fn fail(code: &str) -> CallReply {
        CallReply { ok: false, result: None, error: Some(code.into()) }
    }
    /// The reply for a runner outcome; a cancelled call is always `cancelled`, whatever it printed.
    pub(crate) fn from_outcome(outcome: custom_connector_runner::Outcome) -> CallReply {
        match (outcome.error, outcome.stdout) {
            (Some(code), _) => CallReply::fail(&code),
            (None, Some(bytes)) => match custom_connector_runner::parse_result(&bytes) {
                Ok(value) => {
                    match value.get("error").and_then(Value::as_str) {
                        Some(code) if !code.is_empty() && code.len() <= 80 &&
                            code.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') =>
                            CallReply::fail(code),
                        _ => CallReply::ok(value),
                    }
                }
                Err(code) => CallReply::fail(&code),
            },
            (None, None) => CallReply::fail("invalid_result"),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallInput {
    pub call_id: String,
    pub connection_id: String,
    pub revision: u64,
    pub tool: String,
    #[serde(default)]
    pub args: Value,
    pub expires_at: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmInput {
    #[serde(default)]
    pub allowed_tools: Option<Vec<String>>,
    #[serde(default)]
    pub poll_tool: Option<String>,
    #[serde(default)]
    pub record_events: std::collections::BTreeSet<String>,
    #[serde(default)]
    pub allow_wake: bool,
    /// Empty for a first confirmation: nothing created this connection yet, so the device makes
    /// the id and the server's ready report creates the row with it (03 §3).
    #[serde(default)]
    pub connection_id: Option<String>,
    pub revision: u64,
    pub slug: String,
    pub entry_sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PollTarget {
    connection_id: String,
    connector_id: String,
    revision: u64,
}

/// The webview forwards this message unchanged. The cursor stays on the device
/// until the server acknowledges this batch.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolledBatch {
    r#type: &'static str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    truncated: bool,
    #[serde(flatten)]
    progress: custom_connector_runner::PollProgress,
    connection_id: String,
    revision: u64,
    batch_id: String,
    events: Vec<Value>,
}

#[test]
fn polled_batch_serializes_as_the_realtime_event() {
    let event = json!({ "sourceId": "note-1", "occurredAt": "2026-12-01T00:00:00Z" });
    let batch = PolledBatch {
        r#type: "connector.event",
        truncated: false,
        progress: Default::default(),
        connection_id: "con_c".into(),
        revision: 3,
        batch_id: "con_c-2".into(),
        events: vec![event.clone()],
    };
    assert_eq!(
        serde_json::to_value(batch).unwrap(),
        json!({
            "type": "connector.event",
            "connectionId": "con_c",
            "revision": 3,
            "batchId": "con_c-2",
            "events": [event],
        })
    );
}

async fn off_thread<T, F>(work: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "read_failed".to_string())?
}

/// Read the package the card named from its standard directory and check it is the confirmed one.
pub fn confirmed_package(packages_root: &std::path::Path, slug: &str, entry_sha256: &str) -> Result<Package, String> {
    if !custom_connectors::valid_slug(slug) {
        return Err("slug_invalid".into());
    }
    if !custom_connector_store::valid_sha256(entry_sha256) {
        return Err("entry_invalid".into());
    }
    let package = custom_connectors::load(slug, &packages_root.join(slug))?;
    // Reject an entry that changed after the card was posted. Record scope is checked separately.
    if package.sha256 != entry_sha256 {
        return Err("needs_reauth".into());
    }
    Ok(package)
}

fn grant_file() -> Result<std::path::PathBuf, String> {
    custom_connectors::grants_file()
}

fn cursors_file() -> Result<std::path::PathBuf, String> {
    custom_connectors::cursors_file()
}

// The entry hash does not cover the manifest. Bind full-text scope separately so a
// manifest-only edit cannot turn a previously confirmed excerpt poll into a record source.
fn record_scope(package: &Package) -> Option<std::collections::BTreeSet<String>> {
    package.manifest.events.iter()
        .filter(|(_, spec)| spec["recordFormat"] == "text")
        .map(|(name, spec)| custom_connectors::record_fields::scope(name, spec))
        .collect()
}

fn scope_matches(package: &Package, grant: &Grant) -> bool {
    package.sha256 == grant.entry_sha256 && record_scope(package).as_ref() == Some(&grant.record_events)
}

/// confirm / execute / collect / ack share one body: read grants, then act. Kept here so each
/// command's own function stays a thin wrapper a test can call with a temp directory.
pub fn confirm_in(
    file: &std::path::Path,
    packages_root: &std::path::Path,
    context: &Context,
    input: &ConfirmInput,
) -> Result<(Grant, String), String> {
    if !context.valid() || input.revision == 0 {
        return Err("permission_denied".into());
    }
    let connection_id = match input.connection_id.as_deref().filter(|value| !value.is_empty()) {
        Some(value) if value.starts_with("con_") && value.len() == 30 => value.to_owned(),
        Some(_) => return Err("permission_denied".into()),
        None => custom_connectors::new_connection_id(),
    };
    let package = confirmed_package(packages_root, &input.slug, &input.entry_sha256)?;
    let mut grants = custom_connector_store::load_grants(file)?;
    if let Some(names) = &input.allowed_tools {
        if names.is_empty() || names.len() > package.manifest.tools.len()
            || names.iter().enumerate().any(|(i, name)| package.manifest.tool(name).is_none() || names[..i].contains(name))
            || input.poll_tool != package.manifest.poll.as_ref().map(|p| p.tool.clone())
            || (input.allow_wake && !input.poll_tool.as_ref().is_some_and(|t| names.contains(t))) {
            return Err("permission_denied".into());
        }
    }
    if record_scope(&package).as_ref() != Some(&input.record_events)
        || (!input.record_events.is_empty() && (input.allowed_tools.is_none() || input.poll_tool.is_none()))
    {
        return Err("needs_reauth".into());
    }
    let grant = Grant {
        record_events: input.record_events.clone(),
        allowed_tools: input.allowed_tools.clone(),
        poll_tool: input.poll_tool.clone(),
        allow_wake: input.allow_wake,
        owner_id: context.owner_id.clone(),
        device_id: context.device_id.clone(),
        connection_id,
        connector_id: format!("custom:{}", input.slug),
        slug: input.slug.clone(),
        entry_sha256: package.sha256,
        revision: input.revision,
    };
    custom_connector_store::upsert_grant(&mut grants, grant.clone());
    custom_connector_store::save_grants(file, &grants)?;
    Ok((grant, input.slug.clone()))
}

pub(crate) fn ready_message(connection_id: &str, slug: &str, hash: &str, revision: u64) -> Value {
    json!({
        "type": "connector.custom.ready",
        "connectionId": connection_id,
        "slug": slug,
        "entrySha256": hash,
        "revision": revision,
    })
}

pub(crate) fn scoped_ready(grant: &Grant, hash: &str) -> Value {
    let mut message = ready_message(&grant.connection_id, &grant.slug, hash, grant.revision);
    if let Some(tools) = &grant.allowed_tools {
        message["allowedTools"] = json!(tools);
        if !grant.record_events.is_empty() {
            message["recordEvents"] = json!(grant.record_events);
        }
        message["allowWake"] = json!(grant.allow_wake);
    }
    message
}

/// The owner confirmed this package on this device. Writes the grant and reports it ready; a hash
/// mismatch writes nothing, so the card can show `needs_reauth` and the Bot re-proposes.
#[tauri::command]
pub async fn custom_connector_confirm(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    confirm: ConfirmInput,
) -> Result<Value, String> {
    main_window(&window)?;
    if confirm.allowed_tools.is_none() { return Err("permission_denied".into()); }
    off_thread(move || {
        let (grant, _) = confirm_in(&grant_file()?, &custom_connectors::packages_root()?, &context, &confirm)?;
        let _ = app.emit_to(
            "main",
            "custom-connector-ready",
            scoped_ready(&grant, &grant.entry_sha256),
        );
        Ok(json!("ok"))
    })
    .await
}

/// One call, checked in the order the owner's consent narrows: a grant for this connection, the
/// confirmed revision, the entry on disk still hashing to the confirmed value, the tool declared by
/// the manifest, and a deadline still ahead.
/// The checks before an entry runs, with the files they read named so a test drives the same code:
/// a grant for this connection at this revision, the package on disk hashing to the confirmed
/// value, the tool the manifest declares, and a deadline still ahead.
pub fn check_call(
    grants_file: &std::path::Path,
    packages_root: &std::path::Path,
    context: &Context,
    call: &CallInput,
    now: u64,
) -> Result<(Package, u64), String> {
    let grants = custom_connector_store::load_grants(grants_file)?;
    let grant = custom_connector_store::authorize(&grants, context, &call.connection_id, call.revision)?.clone();
    let package = custom_connectors::load(&grant.slug, &packages_root.join(&grant.slug))?;
    // A package whose entry changed is never run: that is exactly the case the owner's confirmation
    // exists for, and the server turns the connector to needs_reauth on the report that follows.
    if !scope_matches(&package, &grant) {
        return Err("needs_reauth".into());
    }
    if package.manifest.tool(&call.tool).is_none() {
        return Err("tool_unknown".into());
    }
    if !grant.allows(&call.tool) { return Err("permission_denied".into()); }
    let expires_ms = parse_iso_ms(&call.expires_at).ok_or_else(|| "cancelled".to_string())?;
    if now >= expires_ms {
        return Err("cancelled".into());
    }
    Ok((package, expires_ms))
}

/// What a hash change is reported as: the package's own slug, the hash observed on disk, and the
/// revision this device had confirmed. The server turns an installed connector to `needs_reauth`
/// only on a ready report naming a different hash, so the refusal alone would leave its row stale.
pub fn reauth_report(
    grants_file: &std::path::Path,
    packages_root: &std::path::Path,
    context: &Context,
    connection_id: &str,
) -> Option<(String, String, u64)> {
    let grants = custom_connector_store::load_grants(grants_file).ok()?;
    let grant = grants
        .iter()
        .find(|item| item.matches(context) && item.connection_id == connection_id)?;
    let package = custom_connectors::load(&grant.slug, &packages_root.join(&grant.slug)).ok()?;
    (package.sha256 != grant.entry_sha256).then(|| (grant.slug.clone(), package.sha256.clone(), grant.revision))
}

pub async fn execute_call(app: AppHandle, context: Context, call: &CallInput) -> Result<CallReply, String> {
    let grants_file = grant_file()?;
    let packages_root = custom_connectors::packages_root()?;
    let (package, expires_ms) = match check_call(
        &grants_file,
        &packages_root,
        &context,
        call,
        custom_connector_runner::now_ms(),
    ) {
        Ok(found) => found,
        Err(code) => {
            // A hash change is reported as a ready report with the hash the device now holds: that
            // is the one thing that moves the server's row to needs_reauth (03 §5).
            if code == "needs_reauth" {
                if let Some((slug, sha256, revision)) =
                    reauth_report(&grants_file, &packages_root, &context, &call.connection_id)
                {
                    let _ = app.emit_to(
                        "main",
                        "custom-connector-ready",
                        ready_message(&call.connection_id, &slug, &sha256, revision),
                    );
                }
            }
            return Ok(CallReply::fail(&code));
        }
    };
    let Value::Object(args) = &call.args else {
        return Ok(CallReply::fail("invalid_arguments"));
    };
    let flag = Arc::new(AtomicBool::new(false));
    let state = app.state::<CustomConnectorState>();
    state.track(&call.call_id, &call.connection_id, flag.clone());
    let outcome = custom_connector_runner::run_call(&package, &call.tool, args, &flag, expires_ms);
    state.untrack(&call.call_id);
    // A cancel and a normal exit can race; the flag is the truth, because the answer must never
    // look like a result the server would accept after it gave up.
    if flag.load(Ordering::SeqCst) {
        return Ok(CallReply::fail("cancelled"));
    }
    Ok(CallReply::from_outcome(outcome))
}

#[tauri::command]
pub async fn custom_connector_execute(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    call: CallInput,
) -> Result<CallReply, String> {
    main_window(&window)?;
    if !context.valid() {
        return Ok(CallReply::fail("permission_denied"));
    }
    let app = app.clone();
    let call = call;
    off_thread(move || tauri::async_runtime::block_on(execute_call(app, context, &call))).await
}

/// Cancel one call by `callId`: the runner's flag is set and the entry's process group is killed on
/// its next 25 ms tick.
#[tauri::command]
pub async fn custom_connector_cancel(app: AppHandle, window: WebviewWindow, call_id: String) -> Result<(), String> {
    main_window(&window)?;
    app.state::<CustomConnectorState>().cancel(&call_id);
    Ok(())
}

/// Which of this session's connections may poll, and at what interval. A connection whose package
/// changed is reported blocked and never polled. The webview drives one collect per interval.
#[tauri::command]
pub async fn custom_connector_poll(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connections: Vec<PollTarget>,
) -> Result<Value, String> {
    main_window(&window)?;
    off_thread(move || {
        let report = poll_in(&grant_file()?, &custom_connectors::packages_root()?, &context, connections)?;
        app.state::<CustomConnectorState>().keep(
            &report["installed"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|row| row["connectionId"].as_str().map(str::to_owned))
                .collect::<Vec<_>>(),
        );
        Ok(report)
    })
    .await
}

/// Recheck the saved grant and package on each new socket, including packages with no poll tool.
pub(crate) fn poll_in(
    file: &std::path::Path,
    packages_root: &std::path::Path,
    context: &Context,
    connections: Vec<PollTarget>,
) -> Result<Value, String> {
    if !context.valid() {
        return Err("permission_denied".into());
    }
    let grants = custom_connector_store::load_grants(file)?;
    let mut installed = Vec::new();
    let mut blocked = Vec::new();
    let mut ready = Vec::new();
    for target in connections {
        let Ok(grant) = custom_connector_store::authorize(&grants, context, &target.connection_id, target.revision)
        else { continue; };
        if grant.connector_id != target.connector_id {
            continue;
        }
        if let Ok(package) = custom_connectors::load(&grant.slug, &packages_root.join(&grant.slug)) {
            let matches = scope_matches(&package, grant);
            if package.sha256 != grant.entry_sha256 || matches {
                ready.push(scoped_ready(grant, &package.sha256));
            }
            if matches {
                installed.push(json!({
                    "connectionId": target.connection_id,
                    "revision": target.revision,
                    "everySeconds": package.manifest.poll.as_ref().filter(|poll| grant.allows_poll(&poll.tool)).map(|poll| poll.every_seconds.max(30)),
                }));
                continue;
            }
        }
        blocked.push(target.connection_id);
    }
    Ok(json!({ "installed": installed, "blocked": blocked, "ready": ready }))
}

/// One poll. Runs the manifest's poll tool with the stored cursor, cuts the events, and emits the
/// batch for the webview to send. Only non-empty batches need a server acknowledgement.
#[tauri::command]
pub async fn custom_connector_collect(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    batch_id: String,
) -> Result<Value, String> {
    main_window(&window)?;
    off_thread(move || collect_in(&app, &context, &connection_id, &batch_id)).await
}

// Different connections share both files. Serialize only their read-modify-write steps,
// never the external poll. Re-read the cursor after the poll to reject a stale result.
static POLL_STATE: std::sync::Mutex<()> = std::sync::Mutex::new(());

// The webview's newBatchId prefixes each id with the connection id and a dash.
fn batch_for(batch_id: &str, connection_id: &str) -> bool {
    batch_id.strip_prefix(connection_id).is_some_and(|suffix| suffix.starts_with('-'))
}

// A renewed record grant hides records from the previous revision on the server.
// Replay from the beginning and isolate late acks too. Wire IDs remain unchanged.
pub(crate) fn poll_keys(grant: &custom_connector_store::Grant, batch: &str) -> Result<(String, String), String> {
    let id = &grant.connection_id;
    if !batch_for(batch, id) {
        return Err("invalid_arguments".into());
    }
    if grant.record_events.is_empty() {
        return Ok((id.clone(), batch.to_owned()));
    }
    let key = format!("{id}:{}", grant.revision);
    let pending = format!("{key}{}", &batch[id.len()..]);
    Ok((key, pending))
}

pub(crate) fn record_poll(
    file: &std::path::Path,
    batches: &std::path::Path,
    connection_id: &str,
    batch_id: &str,
    expected: &str,
    next: Option<&str>,
    has_events: bool,
) -> Result<bool, String> {
    let _lock = POLL_STATE.lock().map_err(|_| "read_failed".to_string())?;
    let mut cursors = custom_connector_store::load_cursors(file)?;
    if custom_connector_store::cursor_of(&cursors, connection_id) != expected {
        return Err("poll_superseded".into());
    }
    let next = next.filter(|value| !value.trim().is_empty()).unwrap_or(expected);
    if !has_events && next == expected {
        return Ok(false);
    }
    let mut pending = custom_connector_store::load_pending(batches)?;
    if has_events {
        if !batch_for(batch_id, connection_id) || pending.contains_key(batch_id) {
            return Err("invalid_arguments".into());
        }
        // A retry polls from the same committed cursor. Only its own ack can advance it.
        pending.retain(|id, _| !batch_for(id, connection_id));
        pending.insert(batch_id.to_owned(), next.to_owned());
        custom_connector_store::save_pending(batches, &pending)?;
        return Ok(true);
    }
    // A quiet first poll may initialize the baseline. Never skip undelivered events.
    if !pending.keys().any(|id| batch_for(id, connection_id)) {
        cursors.insert(connection_id.to_owned(), next.to_owned());
        custom_connector_store::save_cursors(file, &cursors)?;
    }
    Ok(false)
}

fn collect_in(app: &AppHandle, context: &Context, connection_id: &str, batch_id: &str) -> Result<Value, String> {
    if !context.valid() || batch_id.is_empty() || batch_id.len() > 200 {
        return Err("permission_denied".into());
    }
    let grants = custom_connector_store::load_grants(&grant_file()?)?;
    let Some(grant) = grants
        .iter()
        .find(|item| item.matches(context) && item.connection_id == connection_id)
    else {
        return Err("permission_denied".into());
    };
    let package = custom_connectors::load(&grant.slug, &custom_connectors::package_root(&grant.slug)?)?;
    if !scope_matches(&package, grant) {
        return Ok(json!({ "blocked": "needs_reauth" }));
    }
    if !package.manifest.poll.as_ref().is_some_and(|p| grant.allows_poll(&p.tool)) {
        return Err("permission_denied".into());
    }
    let (cursor_key, pending_key) = poll_keys(grant, batch_id)?;
    let cursors = custom_connector_store::load_cursors(&cursors_file()?)?;
    let cancelled = AtomicBool::new(false);
    match custom_connector_runner::poll(&package, &cursors, &cursor_key, &cancelled) {
        Ok(custom_connector_runner::PollPage { events: output, next, truncated, progress }) => {
            let events = output.as_array().ok_or("invalid_result")?;
            if !custom_connector_store::load_grants(&grant_file()?)?.contains(grant) {
                return Err("permission_denied".into());
            }
            if !record_poll(
                &cursors_file()?,
                &custom_connectors::batches_file()?,
                &cursor_key,
                &pending_key,
                &custom_connector_store::cursor_of(&cursors, &cursor_key),
                next.as_deref(),
                !events.is_empty(),
            )? {
                let mut quiet = json!(progress);
                quiet["emitted"] = Value::Null;
                return Ok(quiet);
            }
            let batch = PolledBatch {
                // An older server ignores this discriminator, so cannot ack records as excerpts.
                r#type: if events[0].get("record").is_some() { "connector.record" } else { "connector.event" },
                truncated,
                progress,
                connection_id: connection_id.to_owned(),
                revision: grant.revision,
                batch_id: batch_id.to_owned(),
                events: events.clone(),
            };
            let _ = app.emit_to("main", "custom-connector-event", batch);
            Ok(json!({ "emitted": batch_id }))
        }
        Err(code) => Ok(json!({ "error": code })),
    }
}

/// The server wrote the batch: its cursor becomes the poll's starting point. An ack naming a batch
/// this device never held (or already acked) changes nothing, so a duplicate is harmless.
#[tauri::command]
pub async fn custom_connector_ack(
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    batch_id: String,
) -> Result<bool, String> {
    main_window(&window)?;
    off_thread(move || {
        if !context.valid() {
            return Err("permission_denied".into());
        }
        let grants = custom_connector_store::load_grants(&grant_file()?)?;
        let grant = grants.iter().find(|item| item.matches(&context) && item.connection_id == connection_id)
            .ok_or("permission_denied")?;
        let (cursor_key, pending_key) = poll_keys(grant, &batch_id)?;
        ack_in(&cursors_file()?, &custom_connectors::batches_file()?, &cursor_key, &pending_key)
    })
    .await
}

/// The ack's own body: the batch's cursor is recorded by the collect that emitted it, keyed by the
/// batch id, so a restart before the ack sends the same batch again instead of skipping it.
pub fn ack_in(file: &std::path::Path, batches: &std::path::Path, connection_id: &str, batch_id: &str) -> Result<bool, String> {
    if !batch_for(batch_id, connection_id) {
        return Ok(false);
    }
    let _lock = POLL_STATE.lock().map_err(|_| "read_failed".to_string())?;
    let mut pending = custom_connector_store::load_pending(batches)?;
    let Some(cursor) = pending.remove(batch_id) else {
        return Ok(false);
    };
    // A pre-upgrade file can contain multiple retries for this connection.
    pending.retain(|id, _| !batch_for(id, connection_id));
    let mut cursors: Cursors = custom_connector_store::load_cursors(file)?;
    custom_connector_store::commit_ack(&mut cursors, connection_id, &cursor);
    custom_connector_store::save_cursors(file, &cursors)?;
    custom_connector_store::save_pending(batches, &pending)?;
    Ok(true)
}
