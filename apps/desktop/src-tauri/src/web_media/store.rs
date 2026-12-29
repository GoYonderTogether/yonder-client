use super::{Job, Result, MIB};
use ring::{
    digest::{digest, SHA256},
    rand::{SecureRandom, SystemRandom},
};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

const TTL: Duration = Duration::from_secs(7 * 86400);
const TYPES: &[(&str, &str)] = &[
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("m4a", "audio/mp4"),
    ("wav", "audio/wav"),
    ("mp3", "audio/mpeg"),
    ("ogg", "audio/ogg"),
    ("aac", "audio/aac"),
    ("jpg", "image/jpeg"),
    ("png", "image/png"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
    ("avif", "image/avif"),
    ("srt", "application/x-subrip"),
    ("txt", "text/plain"),
];
static LOCK: Mutex<()> = Mutex::new(());

pub(super) fn owner_dir(root: &Path, owner: &str) -> Result<PathBuf> {
    if owner.trim().is_empty() || owner.len() > 128 {
        return Err("invalid_input");
    }
    let dir = root.join(hex(digest(&SHA256, owner.as_bytes()).as_ref()));
    for path in [root, dir.as_path()] {
        fs::create_dir_all(path).map_err(|_| "file_unavailable")?;
        if !path.symlink_metadata().is_ok_and(|s| s.is_dir()) {
            return Err("file_unavailable");
        }
    }
    Ok(dir)
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn valid(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(super) fn identify(path: &Path, mime: &str) -> Result<&'static str> {
    let mut header = [0u8; 128];
    let count = File::open(path)
        .and_then(|mut f| f.read(&mut header))
        .map_err(|_| "file_unavailable")?;
    let data = &header[..count];
    let sig = |start: usize, value: &[u8]| data.get(start..start + value.len()) == Some(value);
    Ok(if sig(4, b"ftyp") {
        if sig(8, b"M4A ") || mime == "audio/mp4" {
            "m4a"
        } else if sig(8, b"avif") {
            "avif"
        } else {
            "mp4"
        }
    } else if sig(0, b"\xff\xd8\xff") {
        "jpg"
    } else if sig(0, b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if sig(0, b"GIF89a") || sig(0, b"GIF87a") {
        "gif"
    } else if sig(0, b"RIFF") && sig(8, b"WEBP") {
        "webp"
    } else if sig(0, b"RIFF") && sig(8, b"WAVE") {
        "wav"
    } else if sig(0, b"OggS") {
        "ogg"
    } else if sig(0, b"\x1a\x45\xdf\xa3") {
        "webm"
    } else if sig(0, b"ID3") || sig(0, b"\xff\xfb") || sig(0, b"\xff\xf3") || sig(0, b"\xff\xf2") {
        "mp3"
    } else if sig(0, b"\xff\xf1") || sig(0, b"\xff\xf9") {
        "aac"
    } else if path.metadata().is_ok_and(|m| m.len() <= 2 * MIB)
        && fs::read_to_string(path)
            .is_ok_and(|s| s.contains("-->") || s.trim_start().starts_with('{'))
    {
        "txt"
    } else {
        return Err("media_unavailable");
    })
}

pub(super) fn find(dir: &Path, id: &str) -> Result<PathBuf> {
    if !valid(id, 32) {
        return Err("invalid_input");
    }
    for (ext, _) in TYPES {
        let path = dir.join(format!("{id}.{ext}"));
        if path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && !expired(&m))
        {
            return Ok(path);
        }
    }
    Err("file_unavailable")
}
fn expired(metadata: &fs::Metadata) -> bool {
    metadata
        .modified()
        .ok()
        .and_then(|m| m.elapsed().ok())
        .is_some_and(|age| age > TTL)
}
pub(super) fn cleanup(root: &Path) {
    if root.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        if let Ok(_lock) = LOCK.lock() {
            let _ = sweep(root);
        }
    }
}
fn sweep(root: &Path) -> Result<u64> {
    let mut total = 0u64;
    for owner in fs::read_dir(root)
        .map_err(|_| "file_unavailable")?
        .flatten()
    {
        if !valid(&owner.file_name().to_string_lossy(), 64)
            || !owner.file_type().is_ok_and(|t| t.is_dir())
        {
            continue;
        }
        let Ok(files) = fs::read_dir(owner.path()) else {
            continue;
        };
        for file in files.flatten() {
            let Ok(m) = file.path().symlink_metadata() else {
                continue;
            };
            if m.is_file() {
                if expired(&m) && fs::remove_file(file.path()).is_ok() {
                    continue;
                }
                total = total.saturating_add(m.len());
            } else if m.is_dir()
                && expired(&m)
                && file.file_name().to_string_lossy().starts_with(".tmp")
            {
                let _ = fs::remove_dir_all(file.path());
            }
        }
    }
    Ok(total)
}
pub(super) fn clear(dir: &Path) -> Result<()> {
    let _lock = LOCK.lock().map_err(|_| "file_unavailable")?;
    fs::remove_dir_all(dir).map_err(|_| "file_unavailable")
}
pub(super) fn save(dir: &Path, src: &Path, ext: &str, job: &Job) -> Result<Value> {
    let _lock = LOCK.lock().map_err(|_| "file_unavailable")?;
    job.check()?;

    let size = src.metadata().map_err(|_| "file_unavailable")?.len();
    if size == 0 {
        return Err("conversion_failed");
    }
    if size > 300 * MIB
        || sweep(dir.parent().ok_or("file_unavailable")?)?.saturating_add(size) > 1024 * MIB
    {
        return Err("too_large");
    }
    let mut bytes = [0; 16];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "file_unavailable")?;
    let id = hex(&bytes);
    let dest = dir.join(format!("{id}.{ext}"));
    fs::rename(src, &dest).map_err(|_| "file_unavailable")?;
    describe(&dest, ext)
}
pub(super) fn describe(src: &Path, ext: &str) -> Result<Value> {
    let id = src
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("file_unavailable")?;
    let size = src.metadata().map_err(|_| "file_unavailable")?.len();
    let mime = TYPES
        .iter()
        .find(|(k, _)| *k == ext)
        .ok_or("media_unavailable")?
        .1;
    Ok(json!({"id":id,"name":format!("Yonder-{}.{ext}",&id[..12]),"mimeType":mime,"size":size}))
}
#[cfg(desktop)]
pub(super) fn export(src: &Path, dest: &Path, job: &Job) -> Result<Value> {
    let id = src
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("file_unavailable")?;
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .ok_or("file_unavailable")?;

    let mut original = File::open(src).map_err(|_| "file_unavailable")?;
    let mut tmp = tempfile::NamedTempFile::new_in(dest).map_err(|_| "file_unavailable")?;
    std::io::copy(&mut original, &mut tmp)
        .and_then(|_| tmp.flush())
        .map_err(|_| "file_unavailable")?;
    for n in 0..100 {
        job.check()?;
        let suffix = if n == 0 {
            String::new()
        } else {
            format!(" ({n})")
        };
        let name = format!("Yonder-{}{suffix}.{ext}", &id[..12]);
        match tmp.persist_noclobber(dest.join(&name)) {
            Ok(_) => return Ok(json!({"name":name})),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => tmp = e.file,
            Err(_) => return Err("file_unavailable"),
        }
    }
    Err("file_unavailable")
}
