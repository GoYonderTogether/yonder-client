//! macOS-only, explicit local preview. Never dispatch this via the remote file tools.
use super::{main_window, off_thread, preview, Context, Grant, LocalFilesState};
use crate::{local_files_operations::home, local_files_scan::scan_io};
use std::cell::RefCell;
use std::ffi::{c_char, c_void, CString};
use std::fs::{self, File};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{FileExt, PermissionsExt};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, WebviewWindow};

extern "C" {
    fn yonder_mac_preview(
        webview: *mut c_void,
        path: *const c_char,
        finished: extern "C" fn(),
    ) -> bool;
    fn yonder_mac_preview_close();
}

struct Preview {
    context: Context,
    grant: Grant,
    _snapshot: tempfile::TempDir,
}

thread_local! {
    // Only the main AppKit thread presents a preview or releases its temporary clone.
    static CURRENT: RefCell<Option<Preview>> = const { RefCell::new(None) };
}

extern "C" fn finished() {
    CURRENT.with(|slot| slot.take());
}

fn authorized(
    app: &AppHandle,
    context: &Context,
    id: &str,
    revision: u64,
) -> Result<Grant, String> {
    let state = app.state::<LocalFilesState>();
    let grant = state
        .lock()
        .map_err(|_| "read_failed")?
        .grant_for(context, id)?;
    if grant.revision != revision
        || grant.connector_id != "local-files"
        || grant.capabilities.file_tools
    {
        return Err("permission_denied".into());
    }
    Ok(grant)
}

fn valid(app: &AppHandle, item: &Preview) -> bool {
    let grant = &item.grant;
    authorized(app, &item.context, &grant.connection_id, grant.revision)
        .is_ok_and(|now| now.scope == grant.scope && now.root == grant.root)
}

pub(super) fn grants_changed(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if CURRENT.with(|slot| {
            slot.borrow()
                .as_ref()
                .is_some_and(|item| !valid(&handle, item))
        }) {
            unsafe { yonder_mac_preview_close() };
        }
    });
}

fn open_original(grant: &Grant, path: &str) -> Result<(File, PathBuf), &'static str> {
    let resolved = preview::resolve_preview_path(grant, path, true)?;
    // The normal device resolver canonicalizes ancestors. Walk the *original* components
    // with O_NOFOLLOW too, so a symlinked ancestor cannot turn into a preview target.
    let original = match grant.scope.as_str() {
        "folder" => grant.root.join(path),
        "device" => match path.strip_prefix("~/") {
            Some(relative) => home()?.join(relative),
            None => PathBuf::from(path),
        },
        _ => return Err("permission_denied"),
    };
    let file = scan_io::open_root(&original)?;
    Ok((file, resolved))
}

// Small media stay inline. This probe never presents a window or returns a path or file data.
#[tauri::command]
pub async fn local_files_preview_large(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    revision: u64,
    path: String,
) -> Result<bool, String> {
    main_window(&window)?;
    off_thread(move || {
        let grant = authorized(&app, &context, &connection_id, revision)?;
        let (file, _) = open_original(&grant, &path)?;
        let meta = file.metadata().map_err(|_| "read_failed")?;
        Ok(meta.is_file() && meta.len() > preview::ORIGINAL_LIMIT)
    })
    .await
}

fn snapshot(
    grant: &Grant,
    path: &str,
) -> Result<Option<(tempfile::TempDir, PathBuf)>, &'static str> {
    let (file, resolved) = open_original(grant, path)?;
    let metadata = file.metadata().map_err(|_| "read_failed")?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Ok(None);
    }
    let name = resolved.file_name().ok_or("path_invalid")?;
    let ext = resolved
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "xlsx" | "xls" | "pptx" | "ppt" | "pages" | "numbers" | "rtf" | "odt" | "tif" | "tiff"
        | "jp2" | "icns" | "ico" | "psd" | "tga" | "ppm" | "hdr" | "exr" | "aiff" | "aif"
        | "aac" | "caf" | "mpg" | "mpeg" | "3gp" => {}
        "ts" => {
            let mut header = [0; 377];
            if file.read_at(&mut header, 0).ok() != Some(header.len())
                || [0, 188, 376].iter().any(|i| header[*i] != 0x47)
                || (!header.contains(&0) && std::str::from_utf8(&header).is_ok())
            {
                return Ok(None);
            }
        }
        "key" => {
            // Keynote files are ZIP containers. Never pass a textual private key to Quick Look.
            let mut header = [0; 4];
            if file.read_at(&mut header, 0).ok() != Some(4) || &header != b"PK\x03\x04" {
                return Err("unsupported_file");
            }
        }
        "mp4" | "mov" | "m4v" | "mp3" | "m4a" | "wav" | "pdf" | "jpg" | "jpeg" | "png" | "heic" => {
            if metadata.len() <= preview::ORIGINAL_LIMIT {
                return Ok(None);
            }
        }
        _ => return Ok(None),
    }
    // Quick Look reopens a URL asynchronously. Snapshot the authorized descriptor, not
    // the mutable source path. On unsupported volumes leave the original reader in charge.
    let dir = tempfile::Builder::new()
        .prefix("yonder-ql-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir()
        .map_err(|_| "read_failed")?;
    let target = dir.path().join(name);
    let dst = File::open(dir.path()).map_err(|_| "read_failed")?;
    let basename = CString::new(name.as_bytes()).map_err(|_| "path_invalid")?;
    // SAFETY: both descriptors and the single-component NUL-terminated name live through the call.
    if unsafe { libc::fclonefileat(file.as_raw_fd(), dst.as_raw_fd(), basename.as_ptr(), 0) } != 0 {
        return Ok(None);
    }
    fs::set_permissions(&target, fs::Permissions::from_mode(0o400)).map_err(|_| "read_failed")?;
    Ok(Some((dir, target)))
}

#[tauri::command]
pub async fn local_files_quicklook(
    app: AppHandle,
    window: WebviewWindow,
    context: Context,
    connection_id: String,
    revision: u64,
    path: String,
) -> Result<bool, String> {
    main_window(&window)?;
    let handle = app.clone();
    let Some((item, url)) = off_thread(move || {
        let grant = authorized(&handle, &context, &connection_id, revision)?;
        let Some((dir, target)) = snapshot(&grant, &path)? else {
            return Ok(None);
        };
        let url = CString::new(target.as_os_str().as_bytes()).map_err(|_| "path_invalid")?;
        Ok(Some((
            Preview {
                context,
                grant,
                _snapshot: dir,
            },
            url,
        )))
    })
    .await?
    else {
        return Ok(false);
    };
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .with_webview(move |webview| {
            if !valid(&app, &item) {
                let _ = tx.try_send(Err("permission_denied".to_owned()));
                return;
            }
            // SAFETY: Tauri lends a WKWebView on the main thread. AppKit copies the URL
            // before returning and calls finished on the same thread when the panel closes.
            let opened = unsafe { yonder_mac_preview(webview.inner(), url.as_ptr(), finished) };
            if opened {
                CURRENT.with(|slot| slot.replace(Some(item)));
            }
            let _ = tx.try_send(Ok(opened));
        })
        .map_err(|_| "viewer_unavailable")?;
    rx.recv().await.ok_or("viewer_unavailable")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn preview_is_a_read_only_snapshot_of_the_authorized_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let mut grant = Grant {
            root: root.clone(),
            owner_id: "owner".into(),
            device_id: "mac".into(),
            connection_id: "conn".into(),
            connector_id: "local-files".into(),
            scope: "folder".into(),
            capabilities: Default::default(),
            revision: 1,
        };
        let file = root.join("office.xlsx");
        fs::write(&file, b"original").unwrap();
        let (guard, clone) = snapshot(&grant, "office.xlsx").unwrap().unwrap();
        fs::write(&file, b"other").unwrap();
        assert_eq!(fs::read(&clone).unwrap(), b"original");
        assert_eq!(
            fs::metadata(&clone).unwrap().permissions().mode() & 0o777,
            0o400
        );
        drop(guard);
        assert!(!clone.exists());
        assert!(snapshot(&grant, "../office.xlsx").is_err());
        assert!(snapshot(&grant, file.to_str().unwrap()).is_err());
        symlink(&file, root.join("link.xlsx")).unwrap();
        assert!(snapshot(&grant, "link.xlsx").is_err());
        fs::write(root.join("app.ts"), b"export const answer = 42").unwrap();
        assert!(snapshot(&grant, "app.ts").unwrap().is_none());
        fs::write(root.join("note.key"), b"not a Keynote deck").unwrap();
        assert!(snapshot(&grant, "note.key").is_err());
        let movie = File::create(root.join("clip.mp4")).unwrap();
        movie.set_len(preview::ORIGINAL_LIMIT).unwrap();
        assert!(snapshot(&grant, "clip.mp4").unwrap().is_none());
        movie.set_len(preview::ORIGINAL_LIMIT + 1).unwrap();
        assert!(snapshot(&grant, "clip.mp4").unwrap().is_some());
        grant.scope = "device".into();
        symlink(&root, root.join("alias")).unwrap();
        assert!(snapshot(&grant, root.join("alias/office.xlsx").to_str().unwrap()).is_err());
    }
}
