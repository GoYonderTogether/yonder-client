//! The device side of the file connectors: which operations each connector may run, and how.
//!
//! The connector split is the authorization model, so it is checked here as well as on the server:
//! `local-files` is the read connector (`list`, `read`, `search`, `index`, `grep`) and
//! `computer-control` is the write connector (`create`, `edit`, `delete`, `restore`). A device
//! still checks it, because a device command must never trust its sender for what it may touch.
//!
//! Each operation's rules live in their own module — [`local_files_text`] for bytes and versions,
//! [`local_files_scan`] for walking, [`local_files_grep`] for content search — and this file owns
//! the argument contract and the result shapes both sides agree on in TOOLS-V2.

use crate::local_files_access;
use crate::local_files_grep;
use crate::local_files::{GREP_PAYLOAD_BYTES, MAX_OFFSET, MAX_READ_LINES, SCAN_RESULTS};
use crate::local_files_read;
use crate::local_files_mutations::{delete, restore, write};
use crate::local_files_scan::{self, NameFilter, Options};
use crate::local_files_store::{Context, Grant};
use crate::local_files_text::{self as text, check};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

// ponytail: local mutations share one lock; use per-path locks if write throughput warrants it.
#[path = "local_files_operations_history.rs"]
mod history;
static MUTATIONS: std::sync::Mutex<history::History> = std::sync::Mutex::new(history::History::new());
// ponytail: one scan per device process; use a bounded pool if concurrent scans are needed.
static SCAN: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Bumped when an operation's arguments or results change shape; the server reads it from
/// `connector.ready` to decide whether to offer this device the newer parameters. The number lives
/// in `connector_tools.rs` because the terminal reports the same one.
pub const TOOLS_VERSION: u64 = crate::connector_tools::TOOLS_VERSION;

const READ_OPERATIONS: [&str; 5] = ["list", "read", "search", "index", "grep"];
const WRITE_OPERATIONS: [&str; 4] = ["create", "edit", "delete", "restore"];

pub(crate) fn path_in_budget(path: &str, max_units: usize) -> bool {
    path.encode_utf16().count() <= max_units
}
fn search_result_path(path: &Path, folder_scope: bool) -> String {
    let value = path.to_string_lossy();
    if folder_scope {
        value.replace('\\', "/")
    } else {
        value.into_owned()
    }
}
pub(crate) fn home() -> Result<PathBuf, &'static str> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .ok_or("not_found")
}
fn yonder_relative(path: &str) -> Option<&str> {
    let rest = path.strip_prefix("~/")?.strip_prefix(crate::env_paths::FILE_ROOT)?.strip_prefix('/')?;
    let (id, name) = rest.split_once('/')?;
    if id.len() != 32 || !id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name.ends_with(['.', ' '])
        || name.contains(['/', '\\', ':', '\0'])
        || name.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return None;
    }
    let mut components = Path::new(name).components();
    if !matches!(components.next(), Some(std::path::Component::Normal(_)))
        || components.next().is_some()
    {
        return None;
    }
    Some(rest)
}

fn resolve_yonder(relative: &str) -> Result<PathBuf, &'static str> {
    let home = home()?;
    if home.as_os_str().is_empty() || !home.is_absolute() {
        return Err("not_found");
    }
    let yonder = home.join(crate::env_paths::FILE_ROOT);
    if text::link_at(&yonder) {
        return Err("unsupported_file");
    }
    let root = yonder
        .canonicalize()
        .map_err(local_files_access::existing_path_error)?;
    let expected = home
        .canonicalize()
        .map_err(local_files_access::existing_path_error)?
        .join(crate::env_paths::FILE_ROOT);
    let matches = if cfg!(windows) {
        match (root.to_str(), expected.to_str()) {
            (Some(actual), Some(expected)) => actual.eq_ignore_ascii_case(expected),
            _ => root == expected,
        }
    } else {
        root == expected
    };
    if !matches {
        return Err("unsupported_file");
    }
    local_files_access::resolve(&root, relative)
}
pub fn resolve(grant: &Grant, path: &str, new: bool) -> Result<PathBuf, &'static str> {
    if grant.scope == "folder" {
        if text::link_at(&grant.root.join(path)) {
            return Err("unsupported_file");
        }
        return local_files_access::resolve(&grant.root, path);
    }
    let target = Path::new(path);
    if path.is_empty() || path.len() > 4096 || !target.is_absolute() || path.contains('\0') {
        return Err("path_invalid");
    }
    if !new && text::link_at(target) {
        return Err("unsupported_file");
    }
    if new {
        let parent = target
            .parent()
            .ok_or("path_invalid")?
            .canonicalize()
            .map_err(|_| "not_found")?;
        Ok(parent.join(target.file_name().ok_or("path_invalid")?))
    } else {
        target
            .canonicalize()
            .map_err(local_files_access::existing_path_error)
    }
}
/// `offset` and `limit` for `read`, clamped to the documented ranges.
fn read_range(args: &Value) -> Result<(usize, usize), &'static str> {
    let offset = match args.get("offset") {
        None | Some(Value::Null) => 1,
        Some(value) => match value.as_u64() {
            Some(v) if v >= 1 && v <= MAX_OFFSET as u64 => v as usize,
            _ => return Err("path_invalid"),
        },
    };
    let limit = match args.get("limit") {
        None | Some(Value::Null) => MAX_READ_LINES,
        Some(value) => match value.as_u64() {
            Some(v) if v >= 1 && v <= MAX_READ_LINES as u64 => v as usize,
            _ => return Err("path_invalid"),
        },
    };
    Ok((offset, limit))
}

fn flag(args: &Value, key: &str) -> Result<bool, &'static str> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(value)) => Ok(*value),
        Some(_) => Err("path_invalid"),
    }
}

fn string_arg<'a>(args: &'a Value, key: &str) -> Result<Option<&'a str>, &'static str> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.as_str())),
        Some(_) => Err("path_invalid"),
    }
}

/// Read one page of a text file: body, line range, whole-file hash, from one consistent read.
fn read(
    grant: &Grant,
    path: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    let start = if path.is_empty() {
        return Err("path_invalid");
    } else {
        path.to_owned()
    };
    let target = resolve(grant, &start, false)?;
    let (offset, limit) = read_range(args)?;
    // `byteOffset` names a position and `offset` a line, so a call may carry only one of them.
    let from = match args.get("byteOffset") {
        None | Some(Value::Null) => local_files_read::Start::Line(offset),
        Some(value) => {
            if args.get("offset").is_some_and(|v| !v.is_null()) {
                return Err("path_invalid");
            }
            local_files_read::Start::Byte(value.as_u64().ok_or("path_invalid")?)
        }
    };
    let (page, hash) = local_files_read::read_page(&target, from, limit, cancelled, expires)?;
    let body = String::from_utf8(page.content).map_err(|_| "unsupported_file")?;
    let mut result = json!({
        "kind": "read",
        "path": path,
        "content": body,
        "hash": hash,
        "startLine": page.start_line,
        "endLine": page.end_line,
        "totalLines": page.total_lines,
        "truncated": page.truncated,
        "startByte": page.start_byte,
        "endByte": page.end_byte,
    });
    if let Some(bytes) = page.line_bytes {
        result["lineTruncated"] = json!(true);
        result["lineBytes"] = json!(bytes);
    }
    Ok(result)
}

fn listing(
    path: &str,
    start: &str,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    let target = Path::new(path).canonicalize().map_err(|_| "not_found")?;
    let mut entries = Vec::new();
    let mut truncated = false;
    for (index, entry) in fs::read_dir(&target)
        .map_err(|_| "permission_denied")?
        .enumerate()
    {
        check(cancelled, expires)?;
        if index == SCAN_RESULTS {
            truncated = true;
            break;
        }
        let entry = entry.map_err(|_| "operation_failed")?;
        if entry.file_name() == ".yonder-trash" {
            continue;
        }
        let kind = entry.file_type().map_err(|_| "operation_failed")?;
        if kind.is_file() || kind.is_dir() {
            entries.push(json!({
                "name": entry.file_name().to_string_lossy(),
                "type": if kind.is_dir() { "directory" } else { "file" },
            }));
        }
    }
    Ok(json!({"kind": "list", "path": start, "entries": entries, "truncated": truncated}))
}

/// `search` and `index`: file names only, or every entry when there is no query.
fn search(
    grant: &Grant,
    operation: &str,
    raw: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    let query = match string_arg(args, "query")? {
        Some(value) if value.len() > 200 || value.contains('\0') => return Err("path_invalid"),
        value => value.unwrap_or("").trim().to_lowercase(),
    };
    let glob = string_arg(args, "glob")?;
    let start = if raw.is_empty() {
        home()?.to_string_lossy().into_owned()
    } else {
        raw.to_owned()
    };
    let target = resolve(grant, &start, false)?;
    let shown_root = if grant.scope == "folder" {
        search_result_path(&Path::new(&start), true)
    } else {
        start.clone()
    };
    let filter = NameFilter::both(&query, glob, &target)?;
    let options = Options {
        ignored_rules: !flag(args, "includeIgnored")?,
        hidden: flag(args, "includeHidden")?,
    };
    let mut budget = local_files_scan::Budget::new(expires);
    let anchor = if grant.scope == "folder" {
        &grant.root
    } else {
        &target
    };
    let walked = local_files_scan::walk(
        anchor,
        &target,
        &filter,
        &options,
        SCAN_RESULTS,
        cancelled,
        &mut budget,
    )?;
    let mut entries = Vec::new();
    let mut payload = 0usize;
    let mut stop = walked.stop;
    for entry in &walked.entries {
        let shown = shown_entry(grant, &target, &entry.path, &shown_root);
        let max_path = if grant.scope == "folder" { 1024 } else { 4096 };
        if !path_in_budget(&shown, max_path) {
            stop = Some(local_files_scan::StopReason::Budget);
            break;
        }
        let mut item = json!({"path": shown, "type": if entry.is_dir { "directory" } else { "file" }});
        if operation == "search" {
            if let Some(modified) = entry.modified_at_ms {
                item["modifiedAtMs"] = json!(modified);
            }
        }
        let size = serde_json::to_vec(&item)
            .map_err(|_| "operation_failed")?
            .len()
            + 1;
        if payload + size > GREP_PAYLOAD_BYTES {
            stop = Some(local_files_scan::StopReason::Budget);
            break;
        }
        payload += size;
        entries.push(item);
    }
    let mut result = json!({"kind": operation, "path": shown_root, "entries": entries, "truncated": stop.is_some()});
    if let Some(reason) = stop {
        result["stopReason"] = json!(reason.as_str());
    }
    Ok(result)
}

/// The path one entry reports: relative to the folder grant, or the device's own path.
fn shown_entry(grant: &Grant, target: &Path, entry: &Path, shown_root: &str) -> String {
    if grant.scope != "folder" {
        return search_result_path(entry, false);
    }
    let relative = entry.strip_prefix(target).unwrap_or(entry);
    let tail = search_result_path(relative, true);
    if shown_root == "." || shown_root.is_empty() {
        return tail;
    }
    format!("{}/{}", shown_root.trim_end_matches('/'), tail)
}

/// `grep`: content search over a directory or one file.
fn grep(
    grant: &Grant,
    raw: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    if raw.is_empty() {
        return Err("path_invalid");
    }
    let pattern = string_arg(args, "query")?.ok_or("invalid_pattern")?;
    let limit = local_files_grep::limit_from(args.get("limit").and_then(|value| value.as_u64()));
    let literal = flag(args, "literal")?;
    let case_sensitive = flag(args, "caseSensitive")?;
    let mut query = local_files_grep::query(pattern, literal, case_sensitive, limit)?;
    query.files_only = match string_arg(args, "output")? {
        None | Some("matches") => false,
        Some("files") => true,
        Some(_) => return Err("path_invalid"),
    };
    let target = resolve(grant, raw, false)?;
    let shown_root = if grant.scope == "folder" {
        search_result_path(Path::new(raw), true)
    } else {
        raw.to_owned()
    };
    let filter = match string_arg(args, "glob")? {
        Some(pattern) => NameFilter::glob(&target, pattern)?,
        None => NameFilter::none(&target),
    };
    let options = Options {
        ignored_rules: !flag(args, "includeIgnored")?,
        hidden: flag(args, "includeHidden")?,
    };
    let anchor = if grant.scope == "folder" {
        &grant.root
    } else {
        &target
    };
    local_files_grep::run(
        anchor,
        &target,
        &shown_root,
        if grant.scope == "folder" { 1024 } else { 4096 },
        &filter,
        &options,
        &query,
        cancelled,
        expires,
    )
}

/// Size and kind of a file `read` refused as binary; `None` when it cannot be described again.
pub fn binary_detail(grant: &Grant, path: &str) -> Option<(u64, &'static str)> {
    let target = resolve(grant, path, false).ok()?;
    crate::local_files::describe_binary(&target)
}

/// Recover candidate lines only when the file still matches the requested version.
pub fn candidate_lines(
    grant: &Grant,
    path: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Vec<usize>, &'static str> {
    let target = resolve(grant, path, false).map_err(|_| "conflict")?;
    let snapshot = text::snapshot(&target, cancelled, expires).map_err(|error| {
        if error == "cancelled" {
            error
        } else {
            "conflict"
        }
    })?;
    if args["expectedHash"].as_str() != Some(snapshot.hash.as_str()) {
        return Err("conflict");
    }
    Ok(args["oldString"]
        .as_str()
        .map(|old| text::hit_lines(&snapshot.bytes, old, 5))
        .unwrap_or_default())
}

pub fn execute(
    grant: &Grant,
    context: &Context,
    operation: &str,
    path: &str,
    args: &Value,
    recovery: &Path,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    check(cancelled, expires)?;
    let reading = READ_OPERATIONS.contains(&operation);
    if !reading && !WRITE_OPERATIONS.contains(&operation) {
        return Err("permission_denied");
    }
    let _scan = if matches!(operation, "search" | "index" | "grep") {
        Some(SCAN.try_lock().map_err(|_| "operation_failed")?)
    } else {
        None
    };
    let mut mutation = if reading {
        None
    } else {
        Some(MUTATIONS.lock().map_err(|_| "operation_failed")?)
    };
    check(cancelled, expires)?;
    if reading && grant.connector_id != "local-files" {
        return Err("permission_denied");
    }
    if !reading && (grant.connector_id != "computer-control" || !grant.capabilities.file_tools) {
        return Err("permission_denied");
    }
    if let Some(history) = mutation.as_mut() {
        history.prune();
        if operation == "restore" {
            if let Some(id) = args["recoveryId"].as_str().filter(|id| id.starts_with("edit-")) {
                return history.undo(id, grant, context, path, cancelled, expires);
            }
            return restore(grant, context, path, args, recovery, cancelled, expires);
        }
    }
    match operation {
        "read" => {
            if grant.scope == "device" {
                if let Some(relative) = yonder_relative(path) {
                    let target = resolve_yonder(relative)?;
                    let target_str = target.to_str().ok_or("path_invalid")?;
                    let mut result = read(grant, target_str, args, cancelled, expires)?;
                    if let Some(object) = result.as_object_mut() {
                        if matches!(object.get("path"), Some(Value::String(_))) {
                            object.insert("path".to_owned(), Value::String(path.to_owned()));
                        }
                    }
                    return Ok(result);
                }
            }
            read(grant, path, args, cancelled, expires)
        }
        "list" => {
            let start = if path.is_empty() { "." } else { path };
            let target = resolve(grant, start, false)?;
            listing(
                target.to_str().ok_or("path_invalid")?,
                path,
                cancelled,
                expires,
            )
        }
        "search" | "index" => search(grant, operation, path, args, cancelled, expires),
        "grep" => grep(grant, path, args, cancelled, expires),
        "create" | "edit" => {
            let target = resolve(grant, path, operation == "create")?;
            let (mut result, before) = write(operation, path, &target, args, cancelled, expires)?;
            if operation == "edit" {
                if let Some(history) = mutation.as_mut() {
                    history.record(grant, context, path, target, before, &mut result);
                }
            }
            Ok(result)
        }
        "delete" => {
            let target = resolve(grant, path, false)?;
            delete(
                grant, context, path, &target, args, recovery, cancelled, expires,
            )
        }
        _ => Err("path_invalid"),
    }
}

#[cfg(test)]
#[path = "local_files_operations_test.rs"]
mod tests;

#[cfg(test)]
mod yonder_path_tests {
    use super::yonder_relative;

    #[test]
    fn accepts_valid_yonder_read_paths() {
        let id = "0123456789abcdef0123456789abcdef";
        assert_eq!(
            yonder_relative(&format!("~/Yonder/{id}/report.md")),
            Some(format!("{id}/report.md").as_str())
        );
        assert_eq!(
            yonder_relative(&format!("~/Yonder/{id}/报告.pdf")),
            Some(format!("{id}/报告.pdf").as_str())
        );
        assert_eq!(
            yonder_relative(&format!("~/Yonder/{id}/a..b.txt")),
            Some(format!("{id}/a..b.txt").as_str())
        );
    }

    #[test]
    fn rejects_invalid_yonder_read_paths() {
        let id = "0123456789abcdef0123456789abcdef";
        let invalid = [
            format!("~/Yonder/{}/report.md", id.to_ascii_uppercase()),
            format!("~/Yonder/{}/report.md", &id[..31]),
            format!("~/Yonder/{}0/report.md", id),
            format!("~/Yonder/{id}/"),
            format!("~/Yonder/{id}/."),
            format!("~/Yonder/{id}/.."),
            format!("~/Yonder/{id}/sub/report.md"),
            format!("~/Yonder/{id}/sub\\report.md"),
            format!("~/Yonder/{id}/report:stream"),
            format!("~/Yonder/{id}/report\0.md"),
            format!("~/Yonder/{id}/report.md "),
            format!("~/Yonder/{id}/report."),
            format!("~/yonder/{id}/report.md"),
            format!("/tmp/Yonder/{id}/report.md"),
        ];
        for path in invalid {
            assert_eq!(yonder_relative(&path), None, "should reject {path:?}");
        }
    }
}
