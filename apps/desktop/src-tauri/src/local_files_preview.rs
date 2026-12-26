use crate::local_files::SCAN_RESULTS;
use crate::local_files_operations::{home, resolve};
use crate::local_files_read::read_preview_page;
use crate::local_files_scan::scan_io;
use crate::local_files_store::Grant;
use crate::local_files_text::{check, hash, open_regular, snapshot_bytes};
use serde_json::{json, Value};
use std::path::{Component, Path};
use std::sync::atomic::AtomicBool;
use std::time::UNIX_EPOCH;

pub(super) const ORIGINAL_LIMIT: u64 = crate::native_file_viewer::INLINE_LIMIT;
const MAX_RANGE_BYTES: u64 = 1024 * 1024;

fn modified_ms(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn packet(metadata: Value, mut bytes: Vec<u8>) -> Vec<u8> {
    let header = metadata.to_string().into_bytes();
    let mut packet = Vec::with_capacity(4 + header.len() + bytes.len());
    packet.extend((header.len() as u32).to_be_bytes());
    packet.extend(header);
    packet.append(&mut bytes);
    packet
}

pub(crate) fn mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc" => "application/msword",
        "md" | "markdown" => "text/markdown",
        "txt" | "log" => "text/plain",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "zip" => "application/zip",
        "jar" => "application/java-archive",
        "avi" => "video/x-msvideo",
        "json" => "application/json",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" | "heif" => "image/heic",
        "svg" => "image/svg+xml",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

struct TextRequest<'a> {
    offset: u64,
    expected: Option<&'a str>,
}

fn text_request(args: &Value) -> Result<Option<TextRequest<'_>>, &'static str> {
    if !args.is_object() {
        return Err("path_invalid");
    }
    let Some(value) = args.get("textPage") else {
        return Ok(None);
    };
    let value = value.as_object().ok_or("path_invalid")?;
    if value
        .keys()
        .any(|key| !matches!(key.as_str(), "offset" | "expectedSha256"))
    {
        return Err("path_invalid");
    }
    let offset = value
        .get("offset")
        .and_then(Value::as_u64)
        .filter(|offset| *offset <= 9_007_199_254_740_991)
        .ok_or("path_invalid")?;
    let expected = value.get("expectedSha256").map(preview_hash).transpose()?;
    let known = args.get("knownSha256").map(preview_hash).transpose()?;
    if (offset != 0 && (expected.is_none() || known.is_some()))
        || (expected.is_some() && known.is_some())
    {
        return Err("path_invalid");
    }
    Ok(Some(TextRequest { offset, expected }))
}

fn preview_hash(value: &Value) -> Result<&str, &'static str> {
    value
        .as_str()
        .filter(|hash| {
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        })
        .ok_or("path_invalid")
}

/// Who may have a file's bytes: a read-only `local-files` grant for both operations, and a whole-
/// device `computer-control` grant for `asset_original` only. That is how a file the Bot made on this
/// computer comes back into the chat (`computer_files_send`); it needs a grant that already lets the
/// Bot read or run things here, and the preview browser stays a `local-files` feature.
fn original_allowed(grant: &Grant, operation: &str) -> bool {
    match grant.connector_id.as_str() {
        "local-files" => !grant.capabilities.file_tools,
        "computer-control" => {
            operation == "asset_original"
                && grant.scope == "device"
                && (grant.capabilities.file_tools || grant.capabilities.terminal)
        }
        _ => false,
    }
}

pub(super) fn execute(
    grant: &Grant,
    operation: &str,
    path: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Vec<u8>, &'static str> {
    check(cancelled, expires)?;
    if !original_allowed(grant, operation) {
        return Err("permission_denied");
    }
    let preview = operation == "file_preview";
    let text = if preview { text_request(args)? } else { None };
    let target = resolve_preview_path(grant, path, preview)?;
    let handle = scan_io::open_root(&target)?;
    let metadata = handle.metadata().map_err(|_| "read_failed")?;
    if preview && metadata.is_dir() {
        if text
            .as_ref()
            .is_some_and(|request| request.expected.is_some())
        {
            return Err("conflict");
        }
        let mut directory = scan_io::Directory::new(&handle)?;
        let mut entries = Vec::new();
        let mut truncated = false;
        let mut denied_count = 0usize;
        for index in 0..=SCAN_RESULTS {
            check(cancelled, expires)?;
            let Some(raw_name) = directory.next_result()? else {
                break;
            };
            if index == SCAN_RESULTS {
                truncated = true;
                break;
            }
            let Some(name) = raw_name.to_str().filter(|name| {
                !matches!(*name, "." | ".." | ".yonder-trash")
                    && !name.contains(['/', '\\'])
                    && !name.chars().any(char::is_control)
                    && name.encode_utf16().count() <= 255
            }) else {
                continue;
            };
            let stat = match scan_io::stat_child(&handle, &raw_name) {
                Ok(stat) => stat,
                Err("permission_denied") => {
                    denied_count += 1;
                    continue;
                }
                Err(_) => continue,
            };
            if stat.is_symlink {
                continue;
            }
            if stat.is_dir {
                entries.push(json!({"name": name, "type": "directory"}));
            } else if stat.is_file {
                entries.push(json!({"name": name, "type": "file"}));
            }
        }
        if entries.is_empty() && denied_count > 0 {
            return Err("permission_denied");
        }
        return Ok(packet(
            json!({"kind":"directory", "entries":entries, "truncated":truncated}),
            Vec::new(),
        ));
    }
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("unsupported_file")?;
    if let Some(request) = text {
        match read_preview_page(
            &target,
            request.offset,
            request.expected,
            cancelled,
            expires,
        ) {
            Ok(page) => {
                if args["knownSha256"].as_str() == Some(page.sha256.as_str()) {
                    return Ok(packet(
                        json!({"kind":"unchanged", "sha256":page.sha256}),
                        Vec::new(),
                    ));
                }
                let page_sha = hash(&page.content);
                let content = String::from_utf8(page.content).map_err(|_| "unsupported_file")?;
                return Ok(packet(
                    json!({
                        "kind":"text_page", "name":name, "mimeType":"text/plain",
                        "sha256":page.sha256, "offset":request.offset, "nextOffset":page.next_offset,
                        "content":content, "pageSha256":page_sha,
                    }),
                    Vec::new(),
                ));
            }
            Err("binary_file" | "unsupported_file") if request.expected.is_some() => {
                return Err("conflict")
            }
            // A text probe on the first page can discover an original-only file.
            Err("binary_file" | "unsupported_file") => {}
            Err(error) => return Err(error),
        }
    }
    let file = snapshot_bytes(&target, ORIGINAL_LIMIT, cancelled, expires)?;
    if preview && args["knownSha256"].as_str() == Some(file.hash.as_str()) {
        return Ok(packet(
            json!({"kind":"unchanged", "sha256":file.hash}),
            Vec::new(),
        ));
    }
    Ok(packet(
        json!({"kind":"file", "name":name, "mimeType":mime_type(&target), "sha256":file.hash}),
        file.bytes,
    ))
}

pub(super) fn resolve_preview_path(
    grant: &Grant,
    path: &str,
    allow_home_expand: bool,
) -> Result<std::path::PathBuf, &'static str> {
    if allow_home_expand && grant.scope == "device" {
        if let Some(relative) = (path == "~")
            .then_some("")
            .or_else(|| path.strip_prefix("~/"))
            .or_else(|| cfg!(windows).then(|| path.strip_prefix("~\\")).flatten())
        {
            let relative = Path::new(relative);
            if relative
                .components()
                .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir))
            {
                return Err("path_invalid");
            }
            let expanded = home()?.join(relative);
            let expanded_str = expanded.to_str().ok_or("path_invalid")?;
            return resolve(grant, expanded_str, false);
        }
    }
    resolve(grant, path, false)
}

pub(crate) fn stat_file(
    grant: &Grant,
    path: &str,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<Value, &'static str> {
    check(cancelled, expires)?;
    if !original_allowed(grant, "file_preview") {
        return Err("permission_denied");
    }
    let target = resolve_preview_path(grant, path, true)?;
    let handle = scan_io::open_root(&target)?;
    let metadata = handle.metadata().map_err(|_| "read_failed")?;
    let name = target
        .file_name()
        .and_then(|v| v.to_str())
        .unwrap_or(path)
        .to_owned();
    let kind = if metadata.is_dir() {
        "directory"
    } else if metadata.is_file() {
        "file"
    } else {
        return Err("unsupported_file");
    };
    Ok(json!({
        "kind": kind,
        "name": name,
        "mimeType": mime_type(&target),
        "size": metadata.len(),
        "modifiedMs": modified_ms(&metadata),
    }))
}

pub(crate) fn read_file_range(
    grant: &Grant,
    path: &str,
    offset: u64,
    length: u64,
    cancelled: &AtomicBool,
    expires: u64,
) -> Result<(u64, u64, Vec<u8>), &'static str> {
    check(cancelled, expires)?;
    if !original_allowed(grant, "file_preview") {
        return Err("permission_denied");
    }
    let target = resolve_preview_path(grant, path, true)?;
    let file = open_regular(&target)?;
    let metadata = file.metadata().map_err(|_| "read_failed")?;
    let total_size = metadata.len();
    let mod_ms = modified_ms(&metadata);
    if offset >= total_size || length == 0 {
        return Ok((total_size, mod_ms, Vec::new()));
    }
    let want = length.min(MAX_RANGE_BYTES).min(total_size - offset) as usize;
    let mut buf = vec![0u8; want];
    let mut read_total = 0usize;
    while read_total < want {
        check(cancelled, expires)?;
        #[cfg(unix)]
        let n = {
            use std::os::unix::fs::FileExt;
            file.read_at(&mut buf[read_total..], offset + read_total as u64)
                .map_err(|err| match err.kind() {
                    std::io::ErrorKind::PermissionDenied => "permission_denied",
                    _ => "read_failed",
                })?
        };
        #[cfg(not(unix))]
        let n = {
            use std::io::{Read, Seek, SeekFrom};
            let mut file_ref = &file;
            file_ref
                .seek(SeekFrom::Start(offset + read_total as u64))
                .map_err(|_| "read_failed")?;
            file_ref
                .read(&mut buf[read_total..])
                .map_err(|err| match err.kind() {
                    std::io::ErrorKind::PermissionDenied => "permission_denied",
                    _ => "read_failed",
                })?
        };
        if n == 0 {
            break;
        }
        read_total += n;
    }
    buf.truncate(read_total);
    Ok((total_size, mod_ms, buf))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_files::MAX_PAGE_BYTES;
    use crate::local_files_store::Capabilities;
    use crate::local_files_text::now_ms;
    use std::fs;

    fn unpack(packet: &[u8]) -> (Value, &[u8]) {
        let length = u32::from_be_bytes(packet[..4].try_into().unwrap()) as usize;
        (
            serde_json::from_slice(&packet[4..4 + length]).unwrap(),
            &packet[4 + length..],
        )
    }

    fn device_grant(connector: &str, scope: &str, file_tools: bool, terminal: bool) -> Grant {
        Grant {
            root: std::path::PathBuf::from("/"),
            owner_id: "owner".into(),
            device_id: "device".into(),
            connection_id: "connection".into(),
            connector_id: connector.into(),
            scope: scope.into(),
            capabilities: Capabilities {
                file_tools,
                terminal,
                ..Capabilities::default()
            },
            revision: 1,
        }
    }

    #[test]
    fn computer_control_hands_back_an_original_but_does_not_serve_the_preview_browser() {
        let file = std::env::temp_dir().join(format!(
            "yonder-send-original-{}-{}.txt",
            std::process::id(),
            now_ms()
        ));
        fs::write(&file, b"made on this computer").unwrap();
        let path = file.canonicalize().unwrap();
        let path = path.to_str().unwrap();
        let ask = |grant: &Grant, operation: &str| {
            execute(
                grant,
                operation,
                path,
                &json!({}),
                &AtomicBool::new(false),
                now_ms() + 5000,
            )
        };
        for (file_tools, terminal) in [(true, false), (false, true), (true, true)] {
            let grant = device_grant("computer-control", "device", file_tools, terminal);
            let raw = ask(&grant, "asset_original").unwrap();
            assert_eq!(unpack(&raw).1, b"made on this computer");
            assert_eq!(ask(&grant, "file_preview"), Err("permission_denied"));
        }
        // A grant that can neither change files nor run commands is not a reason to hand bytes out.
        let idle = device_grant("computer-control", "device", false, false);
        assert_eq!(ask(&idle, "asset_original"), Err("permission_denied"));
        // A folder grant of `computer-control` does not exist, and would not be served either.
        let folder = device_grant("computer-control", "folder", true, false);
        assert_eq!(ask(&folder, "asset_original"), Err("permission_denied"));
        // Another connector never gets here.
        let other = device_grant("apple-notes", "device", false, false);
        assert_eq!(ask(&other, "asset_original"), Err("permission_denied"));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn authorized_preview_binds_raw_bytes_and_skips_upload_on_matching_sha() {
        let root = std::env::temp_dir().join(format!(
            "yonder-file-preview-{}-{}",
            std::process::id(),
            now_ms()
        ));
        fs::create_dir_all(&root).unwrap();
        let grant = Grant {
            root: root.canonicalize().unwrap(),
            owner_id: "owner".into(),
            device_id: "device".into(),
            connection_id: "connection".into(),
            connector_id: "local-files".into(),
            scope: "folder".into(),
            capabilities: Capabilities {
                file_tools: false,
                ..Capabilities::default()
            },
            revision: 1,
        };
        let bytes = [0, 1, 2, 255];
        fs::write(grant.root.join("原件.pdf"), bytes).unwrap();
        let request = |path, args: Value| {
            execute(
                &grant,
                "file_preview",
                path,
                &args,
                &AtomicBool::new(false),
                now_ms() + 5000,
            )
        };
        let raw = request("原件.pdf", json!({})).unwrap();
        let (meta, got) = unpack(&raw);
        assert_eq!(got, bytes);
        assert_eq!(
            meta,
            json!({"kind":"file","name":"原件.pdf","mimeType":"application/pdf","sha256":hash(&bytes)})
        );
        let cached = request("原件.pdf", json!({"knownSha256":hash(&bytes)})).unwrap();
        assert_eq!(
            unpack(&cached),
            (json!({"kind":"unchanged","sha256":hash(&bytes)}), &[][..])
        );
        let listing = request(".", json!({})).unwrap();
        assert_eq!(
            unpack(&listing),
            (
                json!({"kind":"directory","entries":[{"name":"原件.pdf","type":"file"}],"truncated":false}),
                &[][..]
            )
        );
        assert_eq!(request("../not-in-grant", json!({})), Err("path_invalid"));
        let binary = request("原件.pdf", json!({"textPage":{"offset":0}})).unwrap();
        assert_eq!(unpack(&binary), (meta, &bytes[..]));
        assert_eq!(
            request(
                "原件.pdf",
                json!({"textPage":{"offset":1,"expectedSha256":hash(&bytes)}})
            ),
            Err("conflict")
        );

        // The app requests a text page first, including for binary office and archive originals.
        for (name, data, mime) in [
            ("sheet.xlsx", &b"PK\x03\x04\x00"[..], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            ("files.zip", &b"PK\x03\x04\x00"[..], "application/zip"),
            ("files.jar", &b"PK\x03\x04\x00"[..], "application/java-archive"),
            ("notes.txt", &b"\xff\xfeA\x00"[..], "text/plain"),
        ] {
            fs::write(grant.root.join(name), data).unwrap();
            let raw = request(name, json!({"textPage":{"offset":0}})).unwrap();
            let (meta, bytes) = unpack(&raw);
            assert_eq!(meta["kind"], "file");
            assert_eq!(meta["mimeType"], mime);
            assert_eq!(bytes, data);
        }

        let mut text = b"\xef\xbb\xbf".to_vec();
        text.resize(MAX_PAGE_BYTES - 1, b'x');
        let tail = "点石\r\n𠮷结束\n";
        text.extend_from_slice(tail.as_bytes());
        let file = grant.root.join("口播稿.md");
        fs::write(&file, &text).unwrap();
        let first = request("口播稿.md", json!({"textPage":{"offset":0}})).unwrap();
        let (first, bytes) = unpack(&first);
        assert!(bytes.is_empty());
        let offset = first["nextOffset"].as_u64().unwrap();
        let first_body = first["content"].as_str().unwrap();
        assert_eq!(first["kind"], "text_page");
        assert_eq!(first["offset"], 0);
        assert_eq!(first["sha256"], hash(&text));
        assert_eq!(first["pageSha256"], hash(first_body.as_bytes()));
        assert_eq!(
            offset as usize,
            MAX_PAGE_BYTES - 1
        );
        let second = request(
            "口播稿.md",
            json!({"textPage":{"offset":offset,"expectedSha256":hash(&text)}}),
        )
        .unwrap();
        let (second, bytes) = unpack(&second);
        assert!(bytes.is_empty());
        assert_eq!(second["content"], tail);
        assert_eq!(second["pageSha256"], hash(tail.as_bytes()));
        assert_eq!(second["nextOffset"], Value::Null);
        assert_eq!([first_body.as_bytes(), tail.as_bytes()].concat(), text);
        assert_eq!(
            unpack(
                &request(
                    "口播稿.md",
                    json!({"knownSha256":hash(&text),"textPage":{"offset":0}})
                )
                .unwrap()
            )
            .0,
            json!({"kind":"unchanged","sha256":hash(&text)})
        );
        assert_eq!(
            request("口播稿.md", json!({"textPage":{"offset":offset}})),
            Err("path_invalid")
        );
        assert_eq!(
            request(
                "口播稿.md",
                json!({"textPage":{"offset":offset+1,"expectedSha256":hash(&text)}})
            ),
            Err("path_invalid")
        );
        fs::write(file, "已更新").unwrap();
        assert_eq!(
            request(
                "口播稿.md",
                json!({"textPage":{"offset":offset,"expectedSha256":hash(&text)}})
            ),
            Err("conflict")
        );
        fs::remove_dir_all(root).unwrap();
    }
}
