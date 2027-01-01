use crate::local_files_operations;
use crate::local_files_store::{Context, LocalFilesState, Store};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path};
use tauri::{AppHandle, Manager, WebviewWindow};

const MAX_BYTES: usize = 50 * 1024 * 1024;
const MAX_BASE64_LEN: usize = (MAX_BYTES + 2) / 3 * 4;
const MAX_NAME_BYTES: usize = 255;
const MAX_DIR_ATTEMPTS: usize = 8;
const HEX: &[u8; 16] = b"0123456789abcdef";
const ROOT_DIR: &str = crate::env_paths::FILE_ROOT;

fn main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("permission_denied".into())
    }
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

fn require_device_grant(
    store: &Store,
    context: &Context,
    connection_id: &str,
) -> Result<(), String> {
    let grant = store.grant_for(context, connection_id)?;
    if grant.scope == "device" && grant.connector_id == "local-files" {
        Ok(())
    } else {
        Err("permission_denied".into())
    }
}

fn validate_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > MAX_NAME_BYTES {
        return Err("invalid_name".into());
    }
    if name == "." || name == ".." {
        return Err("invalid_name".into());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("invalid_name".into());
    }
    if name.chars().any(is_forbidden_char) {
        return Err("invalid_name".into());
    }
    if is_windows_reserved(name) {
        return Err("invalid_name".into());
    }
    let mut components = Path::new(name).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err("invalid_name".into()),
    }
}

fn is_forbidden_char(ch: char) -> bool {
    ch.is_control()
        || matches!(
            ch,
            '/' | '\\'
                | '<'
                | '>'
                | ':'
                | '"'
                | '|'
                | '?'
                | '*'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
        )
}

fn is_windows_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end_matches(' ');
    let upper = stem.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    if let Some(rest) = upper
        .strip_prefix("COM")
        .or_else(|| upper.strip_prefix("LPT"))
    {
        return matches!(
            rest,
            "0" | "1"
                | "2"
                | "3"
                | "4"
                | "5"
                | "6"
                | "7"
                | "8"
                | "9"
                | "\u{00B9}"
                | "\u{00B2}"
                | "\u{00B3}"
        );
    }
    false
}

fn decode_bytes(bytes_base64: &str) -> Result<Vec<u8>, String> {
    if bytes_base64.len() > MAX_BASE64_LEN {
        return Err("file_too_large".into());
    }
    let bytes = STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|_| "invalid_data".to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("file_too_large".into());
    }
    Ok(bytes)
}

fn random_id() -> Result<String, String> {
    let mut raw = [0u8; 16];
    getrandom::fill(&mut raw).map_err(|_| "write_failed".to_string())?;
    let mut id = String::with_capacity(raw.len() * 2);
    for byte in raw {
        id.push(HEX[(byte >> 4) as usize] as char);
        id.push(HEX[(byte & 0x0f) as usize] as char);
    }
    Ok(id)
}

fn create_private_dir(path: &Path) -> std::io::Result<()> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

fn open_private_new_file(path: &Path) -> std::io::Result<fs::File> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn write_private_copy(home: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    validate_name(name)?;
    if bytes.len() > MAX_BYTES {
        return Err("file_too_large".into());
    }
    if !home.is_absolute() {
        return Err("not_found".into());
    }
    let home_meta = fs::symlink_metadata(home).map_err(|_| "not_found".to_string())?;
    if crate::local_files_text::link_like(&home_meta) || !home_meta.file_type().is_dir() {
        return Err("write_failed".into());
    }

    let root = home.join(ROOT_DIR);
    if root.parent() != Some(home) || root.file_name() != Some(OsStr::new(ROOT_DIR)) {
        return Err("write_failed".into());
    }
    match create_private_dir(&root) {
        Ok(()) => {}
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => return Err("write_failed".into()),
    }
    let root_meta = fs::symlink_metadata(&root).map_err(|_| "write_failed".to_string())?;
    if crate::local_files_text::link_like(&root_meta) || !root_meta.file_type().is_dir() {
        return Err("write_failed".into());
    }

    for _ in 0..MAX_DIR_ATTEMPTS {
        let id = random_id()?;
        let dir = root.join(&id);
        if dir.parent() != Some(root.as_path()) || dir.file_name() != Some(OsStr::new(&id)) {
            return Err("write_failed".into());
        }
        match create_private_dir(&dir) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("write_failed".into()),
        }
        let dir_meta = fs::symlink_metadata(&dir).map_err(|_| "write_failed".to_string())?;
        if crate::local_files_text::link_like(&dir_meta) || !dir_meta.file_type().is_dir() {
            return Err("write_failed".into());
        }

        let file_path = dir.join(name);
        if file_path.parent() != Some(dir.as_path())
            || file_path.file_name() != Some(OsStr::new(name))
        {
            let _ = fs::remove_dir(&dir);
            return Err("invalid_name".into());
        }

        let mut file = match open_private_new_file(&file_path) {
            Ok(file) => file,
            Err(_) => {
                let _ = fs::remove_dir(&dir);
                return Err("write_failed".into());
            }
        };

        let write_result = file.metadata().and_then(|meta| {
            if !meta.file_type().is_file() {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "not_regular_file",
                ));
            }
            file.write_all(bytes)?;
            file.sync_all()
        });
        drop(file);
        if write_result.is_err() {
            let _ = fs::remove_file(&file_path);
            let _ = fs::remove_dir(&dir);
            return Err("write_failed".into());
        }

        return Ok(format!("~/{ROOT_DIR}/{id}/{name}"));
    }

    Err("write_failed".into())
}

#[tauri::command]
pub async fn local_chat_copy(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    name: String,
    bytes_base64: String,
) -> Result<String, String> {
    main_window(&window)?;
    off_thread(move || {
        {
            let state = app.state::<LocalFilesState>();
            let store = state.lock().map_err(|_| "read_failed".to_string())?;
            require_device_grant(&store, &context, &connection_id)?;
        }
        validate_name(&name)?;
        let bytes = decode_bytes(&bytes_base64)?;
        let home = local_files_operations::home().map_err(str::to_string)?;
        {
            let state = app.state::<LocalFilesState>();
            let store = state.lock().map_err(|_| "read_failed".to_string())?;
            require_device_grant(&store, &context, &connection_id)?;
        }
        write_private_copy(&home, &name, &bytes)
    })
    .await
}

fn existing_chat_copy(home: &Path, path: &str) -> Option<std::path::PathBuf> {
    let (id, name) = path
        .strip_prefix(&format!("~/{ROOT_DIR}/"))?
        .split_once('/')?;
    if id.len() != 32 || !id.bytes().all(|b| HEX.contains(&b)) {
        return None;
    }
    validate_name(name).ok()?;
    let root = home.join(ROOT_DIR);
    let dir = root.join(id);
    for parent in [home, &root, &dir] {
        let meta = fs::symlink_metadata(parent).ok()?;
        if !meta.is_dir() || crate::local_files_text::link_like(&meta) {
            return None;
        }
    }
    let file = dir.join(name);
    let meta = fs::symlink_metadata(&file).ok()?;
    (meta.is_file() && !crate::local_files_text::link_like(&meta)).then_some(file)
}

#[tauri::command]
pub async fn check_local_chat_copy(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    path: String,
    reveal: bool,
) -> Result<bool, String> {
    main_window(&window)?;
    off_thread(move || {
        let home = local_files_operations::home().map_err(str::to_string)?;
        let state = app.state::<LocalFilesState>();
        let store = state.lock().map_err(|_| "read_failed".to_string())?;
        require_device_grant(&store, &context, &connection_id)?;
        drop(store);
        let Some(file) = existing_chat_copy(&home, &path) else {
            return Ok(false);
        };
        if reveal {
            tauri_plugin_opener::reveal_item_in_dir(file)
                .map_err(|_| "reveal_failed".to_string())?;
        }
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_files_store::{Capabilities, Grant};
    use std::path::PathBuf;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let id = random_id().expect("random id");
            let path = std::env::temp_dir().join(format!("yonder-chat-copy-test-{id}"));
            create_private_dir(&path).expect("create temp dir");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample_context() -> Context {
        Context {
            owner_id: "owner-1".into(),
            device_id: "device-1".into(),
            session_id: "session-1".into(),
        }
    }

    fn store_with_grant(
        context: &Context,
        connection_id: &str,
        scope: &str,
        connector_id: &str,
        allowed: bool,
    ) -> Store {
        let mut store = Store::default();
        store.context = Some(context.clone());
        if allowed {
            store.allowed.insert(connection_id.into());
        }
        store.grants.push(Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: connection_id.into(),
            root: PathBuf::from("."),
            scope: scope.into(),
            connector_id: connector_id.into(),
            capabilities: Capabilities::default(),
            revision: 1,
        });
        store
    }

    #[test]
    fn grant_check_requires_device_scope_and_local_files_connector() {
        let ctx = sample_context();
        let ok = store_with_grant(&ctx, "conn-1", "device", "local-files", true);
        assert_eq!(require_device_grant(&ok, &ctx, "conn-1"), Ok(()));

        let folder = store_with_grant(&ctx, "conn-1", "folder", "local-files", true);
        assert_eq!(
            require_device_grant(&folder, &ctx, "conn-1"),
            Err("permission_denied".into())
        );

        let other_connector = store_with_grant(&ctx, "conn-1", "device", "computer-control", true);
        assert_eq!(
            require_device_grant(&other_connector, &ctx, "conn-1"),
            Err("permission_denied".into())
        );

        let unallowed = store_with_grant(&ctx, "conn-1", "device", "local-files", false);
        assert_eq!(
            require_device_grant(&unallowed, &ctx, "conn-1"),
            Err("permission_denied".into())
        );

        let mut other_ctx = ctx.clone();
        other_ctx.session_id = "session-2".into();
        assert_eq!(
            require_device_grant(&ok, &other_ctx, "conn-1"),
            Err("permission_denied".into())
        );
    }

    #[test]
    fn filename_validation_accepts_safe_and_rejects_dangerous() {
        for safe in [
            "report.pdf",
            "my report (2026).txt",
            "中文报告.pdf",
            ".gitignore",
            "archive.tar.gz",
            "console.txt",
            "null.json",
            "com10.txt",
        ] {
            assert_eq!(validate_name(safe), Ok(()), "expected safe: {safe}");
        }

        let too_long = "a".repeat(MAX_NAME_BYTES + 1);
        for bad in [
            "",
            ".",
            "..",
            "...",
            "report.",
            "report ",
            "a/b",
            "a\\b",
            "../secret",
            "/etc/passwd",
            "C:\\Windows\\system32",
            "stream:Zone.Identifier",
            "bad<name>",
            "bad\"name",
            "bad|name",
            "bad?name",
            "bad*name",
            "bad\0name",
            "bad\nname",
            "bad\rname",
            "bad\tname",
            "bad\x7fname",
            "evil\u{202E}fdp.exe",
            "CON",
            "con.txt",
            "PRN",
            "aux.log",
            "NUL.tar.gz",
            "COM1",
            "com9.doc",
            "LPT1 .txt",
            "lpt0",
            "CONIN$",
            "CONOUT$",
            too_long.as_str(),
        ] {
            assert_eq!(
                validate_name(bad),
                Err("invalid_name".into()),
                "expected rejected: {bad:?}"
            );
        }
    }

    #[test]
    fn decode_enforces_base64_and_50_mib_limit() {
        assert_eq!(decode_bytes(""), Ok(Vec::new()));
        assert_eq!(
            decode_bytes(&STANDARD.encode(b"hello")),
            Ok(b"hello".to_vec())
        );
        assert_eq!(decode_bytes("%%%"), Err("invalid_data".into()));

        let over_b64 = "A".repeat(MAX_BASE64_LEN + 4);
        assert_eq!(decode_bytes(&over_b64), Err("file_too_large".into()));

        let over_one_byte = "A".repeat(MAX_BASE64_LEN);
        assert_eq!(decode_bytes(&over_one_byte), Err("file_too_large".into()));

        let mut exact_max = "A".repeat(MAX_BASE64_LEN - 4);
        exact_max.push_str("AAA=");
        assert_eq!(decode_bytes(&exact_max).map(|v| v.len()), Ok(MAX_BYTES));
    }

    #[test]
    fn write_private_copy_creates_unique_private_dirs_and_never_overwrites() {
        let home = TempDir::new();
        let first = write_private_copy(home.path(), "note.txt", b"first").expect("first write");
        let second = write_private_copy(home.path(), "note.txt", b"second").expect("second write");

        assert!(first.starts_with("~/Yonder/") && first.ends_with("/note.txt"));
        assert!(second.starts_with("~/Yonder/") && second.ends_with("/note.txt"));
        assert_ne!(first, second);
        let saved = existing_chat_copy(home.path(), &first).unwrap();
        assert_eq!(fs::read(saved).unwrap(), b"first");
        assert!(
            existing_chat_copy(home.path(), &first.replace("note.txt", "../note.txt")).is_none()
        );
        assert!(existing_chat_copy(home.path(), "~/Yonder/../note.txt").is_none());
        assert!(!first.contains(&home.path().to_string_lossy().to_string()));

        let first_id = first.split('/').nth(2).expect("first id");
        let second_id = second.split('/').nth(2).expect("second id");
        assert_eq!(first_id.len(), 32);
        assert_eq!(second_id.len(), 32);
        assert!(first_id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert!(second_id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_eq!(first, format!("~/{ROOT_DIR}/{first_id}/note.txt"));
        assert_eq!(second, format!("~/{ROOT_DIR}/{second_id}/note.txt"));
        let root_dir = home.path().join(ROOT_DIR);
        let first_dir = root_dir.join(first_id);
        let second_dir = root_dir.join(second_id);
        assert_eq!(
            fs::read(first_dir.join("note.txt")).expect("read first"),
            b"first"
        );
        assert_eq!(
            fs::read(second_dir.join("note.txt")).expect("read second"),
            b"second"
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let root_mode = fs::symlink_metadata(&root_dir)
                .expect("root meta")
                .permissions()
                .mode()
                & 0o777;
            let dir_mode = fs::symlink_metadata(&first_dir)
                .expect("dir meta")
                .permissions()
                .mode()
                & 0o777;
            let file_mode = fs::symlink_metadata(first_dir.join("note.txt"))
                .expect("file meta")
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(root_mode & 0o077, 0);
            assert_eq!(dir_mode & 0o077, 0);
            assert_eq!(file_mode & 0o177, 0);
        }
    }

    #[test]
    fn write_private_copy_rejects_bad_name_relative_home_and_random_ids_differ() {
        let home = TempDir::new();
        assert_eq!(
            write_private_copy(home.path(), "../escape.txt", b"x"),
            Err("invalid_name".into())
        );
        assert_eq!(fs::read_dir(home.path()).expect("read dir").count(), 0);

        assert_eq!(
            write_private_copy(Path::new("relative/home"), "note.txt", b"x"),
            Err("not_found".into())
        );

        let a = random_id().expect("id a");
        let b = random_id().expect("id b");
        assert_eq!(a.len(), 32);
        assert!(a
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, b);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_home_and_symlink_target() {
        use std::os::unix::fs::symlink;

        let base = TempDir::new();
        let real_home = base.path().join("real-home");
        create_private_dir(&real_home).expect("real home");
        let link_home = base.path().join("link-home");
        symlink(&real_home, &link_home).expect("symlink home");

        assert_eq!(
            write_private_copy(&link_home, "note.txt", b"x"),
            Err("write_failed".into())
        );
        assert_eq!(fs::read_dir(&real_home).expect("read real home").count(), 0);

        let victim = base.path().join("victim.txt");
        fs::write(&victim, b"keep").expect("victim");
        let target_link = real_home.join("note.txt");
        symlink(&victim, &target_link).expect("target link");

        assert!(open_private_new_file(&target_link).is_err());
        assert_eq!(fs::read(&victim).expect("read victim"), b"keep");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_yonder_root() {
        use std::os::unix::fs::symlink;

        let base = TempDir::new();
        let home = base.path().join("home");
        let outside = base.path().join("outside");
        create_private_dir(&home).expect("home");
        create_private_dir(&outside).expect("outside");
        let root = home.join(ROOT_DIR);
        symlink(&outside, &root).expect("symlink yonder");

        assert_eq!(
            write_private_copy(&home, "note.txt", b"x"),
            Err("write_failed".into())
        );
        assert_eq!(fs::read_dir(&outside).expect("read outside").count(), 0);

        fs::remove_file(&root).expect("remove symlink");
        let missing = base.path().join("missing");
        symlink(&missing, &root).expect("dangling symlink yonder");

        assert_eq!(
            write_private_copy(&home, "note.txt", b"x"),
            Err("write_failed".into())
        );
        assert!(!missing.exists());
    }
}
