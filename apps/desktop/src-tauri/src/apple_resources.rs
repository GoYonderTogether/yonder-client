use crate::local_files_store::{Context, Grant, Store};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{async_runtime, plugin::TauriPlugin, AppHandle, Manager, Runtime};

#[cfg(target_os = "ios")]
mod alarms;
mod commands;
mod confirmed;
mod contacts;
#[cfg(target_os = "ios")]
mod directory;
#[cfg(target_os = "ios")]
mod directory_record;
#[cfg(target_os = "ios")]
mod location;
mod mac_automation;
#[cfg(target_os = "macos")]
mod note_writes;
mod operation;
mod reminders;
mod source;
mod writes;
use source::{can_read, can_read_granted, permission_status, read_access_mode_granted, Source};

/**
 * The Apple-resource argument set this build executes. The server reads it from each `connector.ready`
 * entry to decide whether to offer operations this build does not have; a build that names none is
 * read as the first version. 3 added `apple_photos_image`; 4 carries PCM packet identity and length.
 */
const TOOLS_VERSION: u64 = 4;
// Keep this aligned with APPLE_CLOCK_TOOLS_VERSION in the connector protocol.
const CLOCK_TOOLS_VERSION: u64 = 13;

#[derive(Default)]
struct AppleResources {
    store: Mutex<Store>,
    ready_epoch: AtomicU64,
    #[cfg(target_os = "ios")]
    directory: Mutex<directory::Directory>,
}

fn tools_version(connector_id: &str) -> u64 {
    #[cfg(target_os = "ios")]
    if connector_id == location::SOURCE {
        return location::TOOLS_VERSION;
    }
    if cfg!(target_os = "ios") && matches!(connector_id, "apple-alarms" | "apple-alarms-write") {
        CLOCK_TOOLS_VERSION
    } else if confirmed::supported(connector_id) {
        confirmed::VERSION
    } else {
        TOOLS_VERSION
    }
}

fn matches_connection(grant: &Grant, context: &Context, connections: &[Revision]) -> bool {
    grant.matches(context)
        && connections
            .iter()
            .any(|entry| entry.id == grant.connection_id && entry.revision == grant.revision)
}

impl AppleResources {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Store>, String> {
        self.store.lock().map_err(|_| "read_failed".into())
    }

    fn invalidate_ready(&self) -> u64 {
        self.ready_epoch.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn complete_ready(
        &self,
        context: &Context,
        epoch: u64,
        allowed_sources: &[(&str, &str)],
        connections: &[Revision],
    ) -> Result<Vec<Value>, String> {
        let mut store = self.lock()?;
        store.require(context)?;
        if self.ready_epoch.load(Ordering::Relaxed) != epoch {
            return Err("cancelled".into());
        }
        #[cfg(target_os = "ios")]
        let directory = {
            let mut directory = self.directory()?;
            directory.reconcile(connections);
            directory
        };
        let ready: Vec<_> = store
            .grants
            .iter()
            .filter_map(|grant| {
                #[cfg(target_os = "ios")]
                if grant.connector_id == Source::AppleFiles.id()
                    && directory.selection(grant).is_none()
                {
                    return None;
                }
                let (_, mode) = allowed_sources
                    .iter()
                    .find(|(source, _)| *source == grant.connector_id.as_str())?;
                matches_connection(grant, context, connections).then_some((grant, *mode))
            })
            .collect();
        let current = ready
            .iter()
            .map(|(grant, mode)| {
                let mut entry = json!({
                    "id": grant.connection_id,
                    "revision": grant.revision,
                    "toolsVersion": tools_version(&grant.connector_id),
                });
                if *mode == "limited" {
                    entry["accessMode"] = Value::String("limited".into());
                }
                entry
            })
            .collect();
        let allowed = ready
            .iter()
            .map(|(grant, _)| grant.connection_id.clone())
            .collect();
        for inactive in store.allowed.difference(&allowed) {
            store.cancel_connection(Some(inactive));
        }
        #[cfg(target_os = "ios")]
        refresh_photo_delta(
            ready
                .iter()
                .find(|(grant, _)| grant.connector_id == Source::ApplePhotos.id())
                .map(|(grant, _)| *grant),
        );
        store.allowed = allowed;
        Ok(current)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Revision {
    id: String,
    revision: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppleGrant {
    #[serde(flatten)]
    connection: Revision,
    connector_id: Source,
}

#[cfg(target_os = "ios")]
extern "C" {
    fn yonder_ios_photo_delta(mode: i32, scope: *const std::ffi::c_char);
    fn yonder_ios_photo_copy_register_bg_tasks();
    fn yonder_ios_photo_copy_configure(config_json: *const std::ffi::c_char, start_now: bool) -> bool;
    fn yonder_ios_photo_copy_sync_now();
    fn yonder_ios_photo_copy_status(context: *mut std::ffi::c_void, reply: commands::Reply);
    fn yonder_ios_photo_copy_clear();
}

#[cfg(target_os = "ios")]
fn photo_delta_lifecycle(mode: i32) {
    // The C entry point advances its cancellation epoch synchronously; work is queued separately.
    unsafe { yonder_ios_photo_delta(mode, std::ptr::null()) };
}

#[cfg(target_os = "ios")]
fn refresh_photo_delta(grant: Option<&Grant>) {
    use sha2::{Digest, Sha256};
    let scope = grant.and_then(|grant| {
        let mut digest = Sha256::new();
        for part in [&grant.owner_id, &grant.device_id, &grant.connection_id] {
            digest.update((part.len() as u64).to_be_bytes());
            digest.update(part.as_bytes());
        }
        digest.update(grant.revision.to_be_bytes());
        std::ffi::CString::new(format!("{:x}", digest.finalize())).ok()
    });
    unsafe { yonder_ios_photo_delta(1, scope.as_ref().map_or(std::ptr::null(), |s| s.as_ptr())) };
}

fn grant_file<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|path| path.join("apple-resource-grants.json"))
        .map_err(|_| "read_failed".into())
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "operation_failed".to_string())?
}

#[tauri::command]
async fn statuses<R: Runtime>(_app: AppHandle<R>) -> Result<Value, String> {
    blocking(move || {
        #[cfg(target_os = "ios")]
        let selected = {
            let state = _app.state::<AppleResources>();
            let directory = state.directory()?;
            if directory.unavailable {
                "unavailable"
            } else if directory.active.is_some() {
                "granted"
            } else {
                "undetermined"
            }
        };
        let statuses = Source::ALL
            .into_iter()
            .map(|source| {
                #[cfg(target_os = "ios")]
                if source == Source::AppleFiles {
                    return (source.id().into(), Value::String(selected.into()));
                }
                (
                    source.id().into(),
                    Value::String(permission_status(source).into()),
                )
            })
            .collect();
        Ok(Value::Object(statuses))
    })
    .await
}

#[tauri::command]
async fn request_permission<R: Runtime>(
    _app: AppHandle<R>,
    connector_id: Source,
    remember_directory: Option<bool>,
) -> Result<&'static str, String> {
    #[cfg(not(target_os = "ios"))]
    let _ = remember_directory;
    #[cfg(target_os = "ios")]
    if connector_id == Source::AppleFiles {
        return _app
            .state::<AppleResources>()
            .choose(remember_directory == Some(true))
            .await;
    }
    source::request_permission(connector_id).await
}

#[tauri::command]
async fn open_settings(connector_id: Source) -> Result<(), String> {
    source::open_settings(connector_id).await
}

#[tauri::command]
async fn activate<R: Runtime>(app: AppHandle<R>, context: Context) -> Result<(), String> {
    blocking(move || {
        let file = grant_file(&app)?;
        let state = app.state::<AppleResources>();
        let mut store = state.lock()?;
        let changed = store.context.as_ref() != Some(&context);
        #[cfg(target_os = "ios")]
        let different_owner = store.context.as_ref().is_some_and(|previous| {
            previous.owner_id != context.owner_id || previous.device_id != context.device_id
        });
        store.activate(&file, context)?;
        if changed {
            state.invalidate_ready();
            #[cfg(target_os = "ios")]
            {
                let mut directory = state.directory()?;
                directory.clear();
                *directory = Default::default();
                if different_owner
                    || !store.grants.iter().any(|g| {
                        g.connector_id == Source::AppleFiles.id()
                            && store.context.as_ref().is_some_and(|ctx| g.matches(ctx))
                    })
                {
                    directory_record::forget();
                }
                photo_delta_lifecycle(if different_owner { 2 } else { 0 });
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn reset<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    forget_directory: Option<bool>,
) -> Result<(), String> {
    #[cfg(not(target_os = "ios"))]
    let _ = forget_directory;
    blocking(move || {
        let state = app.state::<AppleResources>();
        let mut store = state.lock()?;
        // Runtime unmount may precede explicit sign-out.
        #[cfg(target_os = "ios")]
        if forget_directory == Some(true) && store.context.is_none() {
            if let Some(grant) = store.grants.iter().find(|g| {
                g.connector_id == Source::AppleFiles.id() && g.matches(&context)
            }) {
                directory_record::forget_matching(&context, grant);
            }
        }
        if store.context.as_ref() == Some(&context) {
            store.reset();
            state.invalidate_ready();
            #[cfg(target_os = "ios")]
            {
                state.directory()?.clear();
                if forget_directory == Some(true) {
                    directory_record::forget();
                }
                photo_delta_lifecycle(0);
            }
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn authorize<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    grant: AppleGrant,
) -> Result<(), String> {
    let Revision { id, revision } = grant.connection;
    if id.is_empty() || id.len() > 128 || revision == 0 {
        return Err("permission_denied".into());
    }
    blocking(move || {
        if !(cfg!(target_os = "ios") && grant.connector_id == Source::AppleFiles)
            && !can_read(grant.connector_id)
        {
            return Err("permission_denied".into());
        }
        let file = grant_file(&app)?;
        let state = app.state::<AppleResources>();
        let mut store = state.lock()?;
        store.require(&context)?;
        #[cfg(target_os = "ios")]
        let binding = if grant.connector_id == Source::AppleFiles {
            let mut directory = state.directory()?;
            let data = directory.bind_new(&id, &store.grants)?;
            Some((directory, (id.clone(), revision, data)))
        } else {
            None
        };
        let previous = store.grants.clone();
        let connector_id = grant.connector_id.id();
        #[cfg(target_os = "ios")]
        let changed_photo_grant = previous.iter().any(|entry| {
            entry.matches(&context)
                && entry.connector_id == connector_id
                && (entry.connection_id != id || entry.revision != revision)
        });
        let mut replaced = Vec::new();
        store.grants.retain(|entry| {
            if entry.matches(&context) && entry.connector_id == connector_id {
                replaced.push(entry.connection_id.clone());
                false
            } else {
                true
            }
        });
        store.grants.push(Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: id,
            root: PathBuf::new(),
            scope: "device".into(),
            connector_id: connector_id.into(),
            capabilities: Default::default(),
            revision,
        });
        #[cfg(target_os = "ios")]
        if let Some((directory, active)) = &binding {
            if directory.remember {
                if let Err(error) =
                    directory_record::save(&context, store.grants.last().unwrap(), &active.2)
                {
                    store.grants = previous;
                    return Err(error);
                }
            } else {
                directory_record::forget();
            }
        }
        if let Err(error) = store.persist(&file) {
            #[cfg(target_os = "ios")]
            if binding.is_some() {
                directory_record::forget();
            }
            store.grants = previous;
            return Err(error);
        }
        state.invalidate_ready();
        #[cfg(target_os = "ios")]
        if let Some((mut directory, active)) = binding {
            directory.unavailable = false;
            directory.active = Some(active);
        }
        #[cfg(target_os = "ios")]
        if grant.connector_id == Source::ApplePhotos {
            photo_delta_lifecycle(if changed_photo_grant { 2 } else { 0 });
        }
        for id in replaced {
            store.cancel_connection(Some(&id));
            store.allowed.remove(&id);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn revoke<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    connection_id: String,
) -> Result<(), String> {
    blocking(move || {
        let state = app.state::<AppleResources>();
        let mut store = state.lock()?;
        store.require(&context)?;
        state.invalidate_ready();
        store.cancel_connection(Some(&connection_id));
        store.allowed.remove(&connection_id);
        #[cfg(target_os = "ios")]
        if store.grants.iter().any(|entry| {
            entry.matches(&context)
                && entry.connection_id == connection_id
                && entry.connector_id == Source::AppleFiles.id()
        }) {
            state.directory()?.revoke(&connection_id);
        }
        #[cfg(target_os = "ios")]
        if store.grants.iter().any(|entry| {
            entry.matches(&context)
                && entry.connection_id == connection_id
                && entry.connector_id == Source::ApplePhotos.id()
        }) {
            photo_delta_lifecycle(2);
            unsafe { yonder_ios_photo_copy_clear() };
        }
        store
            .grants
            .retain(|entry| !entry.matches(&context) || entry.connection_id != connection_id);
        store.persist(&grant_file(&app)?)
    })
    .await
}

#[tauri::command]
async fn ready<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    connections: Vec<Revision>,
    suspended: Option<bool>,
) -> Result<Vec<Value>, String> {
    blocking(move || {
        let state = app.state::<AppleResources>();
        let (epoch, sources, _selection) = {
            let store = state.lock()?;
            store.require(&context)?;
            let sources = Source::ALL
                .into_iter()
                .filter(|_| suspended != Some(true))
                .filter(|source| {
                    store.grants.iter().any(|grant| {
                        grant.connector_id == source.id()
                            && matches_connection(grant, &context, &connections)
                    })
                })
                .collect::<Vec<_>>();
            #[cfg(target_os = "ios")]
            let selection = {
                let mut directory = state.directory()?;
                if let Some(grant) = store
                    .grants
                    .iter()
                    .find(|g| g.connector_id == Source::AppleFiles.id() && g.matches(&context))
                {
                    directory.restore(&context, grant);
                }
                directory.active.as_ref().map(|(_, _, data)| data.clone())
            };
            #[cfg(not(target_os = "ios"))]
            let selection = ();
            (state.invalidate_ready(), sources, selection)
        };
        // Notes and Voice Memos can restore their OS grants here without opening a permission UI.
        let allowed_sources: Vec<_> = sources
            .into_iter()
            .filter_map(|source| {
                #[cfg(target_os = "ios")]
                if source == Source::AppleFiles {
                    // Do not hold a grant lock across a provider lookup.
                    let status = directory_record::probe(_selection.as_ref()?);
                    let _store = state.lock().ok()?;
                    if state.ready_epoch.load(Ordering::Relaxed) != epoch {
                        return None;
                    }
                    return state
                        .directory()
                        .ok()?
                        .checked(status)
                        .then_some((source.id(), "full"));
                }
                read_access_mode_granted(source).map(|mode| (source.id(), mode))
            })
            .collect();
        state.complete_ready(&context, epoch, &allowed_sources, &connections)
    })
    .await
}

#[tauri::command]
async fn configure_photo_copy_sync(config: Value, start_now: Option<bool>) -> Result<Value, String> {
    #[cfg(target_os = "ios")]
    {
        let encoded = std::ffi::CString::new(config.to_string()).map_err(|_| "invalid_input")?;
        let ok = unsafe { yonder_ios_photo_copy_configure(encoded.as_ptr(), start_now.unwrap_or(true)) };
        if !ok {
            return Err("invalid_input".into());
        }
        return photo_copy_sync_status().await;
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (config, start_now);
        Err("unsupported".into())
    }
}

#[tauri::command]
async fn sync_photo_copies() -> Result<Value, String> {
    #[cfg(target_os = "ios")]
    {
        unsafe { yonder_ios_photo_copy_sync_now() };
        return photo_copy_sync_status().await;
    }
    #[cfg(not(target_os = "ios"))]
    Err("unsupported".into())
}

#[tauri::command]
async fn photo_copy_sync_status() -> Result<Value, String> {
    #[cfg(target_os = "ios")]
    {
        let (sender, mut receiver) = async_runtime::channel(1);
        let context = Box::into_raw(Box::new(sender)).cast::<std::ffi::c_void>();
        unsafe { yonder_ios_photo_copy_status(context, commands::result_reply) };
        return receiver
            .recv()
            .await
            .ok_or_else(|| "read_failed".to_string())?;
    }
    #[cfg(not(target_os = "ios"))]
    Ok(json!({ "configured": false, "state": "unsupported" }))
}

#[tauri::command]
async fn clear_photo_copy_sync() -> Result<(), String> {
    #[cfg(target_os = "ios")]
    unsafe { yonder_ios_photo_copy_clear() };
    Ok(())
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("yonder-apple-resources")
        .setup(|app, _| {
            app.manage(AppleResources::default());
            #[cfg(target_os = "ios")]
            unsafe { yonder_ios_photo_copy_register_bg_tasks() };
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            statuses,
            request_permission,
            open_settings,
            activate,
            reset,
            authorize,
            revoke,
            ready,
            commands::execute,
            commands::execute_attachment,
            commands::cancel,
            configure_photo_copy_sync,
            sync_photo_copies,
            photo_copy_sync_status,
            clear_photo_copy_sync,
        ])
        .build()
}

#[cfg(test)]
mod tests;
