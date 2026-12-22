use super::*;

pub(super) struct Selection {
    path: PathBuf,
    #[cfg(target_os = "macos")]
    picker: std::sync::Arc<crate::local_files_store::FolderPicker>,
}

impl Selection {
    // Called under the same store lock as revoke, before changing any existing grant.
    pub(super) fn validate(self) -> Result<PathBuf, String> {
        #[cfg(target_os = "macos")]
        self.picker.check()?;
        let canonical = self
            .path
            .canonicalize()
            .map_err(|error| match error.kind() {
                std::io::ErrorKind::PermissionDenied => "folder_permission_denied",
                _ => "read_failed",
            })?;
        if canonical.parent().is_none() {
            return Err("path_invalid".into());
        }
        Ok(canonical)
    }
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn choose(
    _: &AppHandle,
    _: &WebviewWindow,
    _: &Context,
    _: &str,
    _: &str,
) -> Result<Selection, String> {
    Err("permission_denied".into())
}

#[cfg(target_os = "macos")]
pub(super) async fn choose(
    app: &AppHandle,
    window: &WebviewWindow,
    context: &Context,
    request: &str,
    id: &str,
) -> Result<Selection, String> {
    let picker = {
        let state = app.state::<LocalFilesState>();
        let mut store = state.lock().map_err(|_| "read_failed".to_string())?;
        store.require(context)?;
        store.begin_picker(request, id)
    };
    let path = choose_read_folder(app, window).await?;
    Ok(Selection { path, picker })
}

#[cfg(target_os = "macos")]
async fn choose_read_folder(app: &AppHandle, window: &WebviewWindow) -> Result<PathBuf, String> {
    if !window.is_focused().unwrap_or(false) {
        return Err("operation_failed".into());
    }
    extern "C" {
        fn yonder_pick_read_folder(cancelled: *mut bool) -> *mut std::os::raw::c_char;
        fn yonder_release_read_folder(path: *mut std::os::raw::c_char);
    }
    use std::os::unix::ffi::OsStrExt;
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let chosen = unsafe {
            let mut cancelled = false;
            let ptr = yonder_pick_read_folder(&mut cancelled);
            if ptr.is_null() {
                Err(if cancelled {
                    "folder_selection_cancelled"
                } else {
                    "read_failed"
                }
                .to_string())
            } else {
                let p = PathBuf::from(std::ffi::OsStr::from_bytes(
                    std::ffi::CStr::from_ptr(ptr).to_bytes(),
                ));
                yonder_release_read_folder(ptr);
                Ok(p)
            }
        };
        let _ = send.send(chosen);
    })
    .map_err(|_| "read_failed")?;
    off_thread(move || receive.recv().map_err(|_| "read_failed".to_string())?).await
}
