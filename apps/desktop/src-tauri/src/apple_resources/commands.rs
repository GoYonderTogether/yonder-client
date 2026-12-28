use super::operation::{operation_kind, valid_args, Operation};
use super::{blocking, can_read, AppleResources, Source};
use crate::local_files_store::Context;
use serde::Deserialize;
use serde_json::Value;
use std::{
    ffi::{c_char, c_void, CString},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{async_runtime, ipc::Response, AppHandle, Manager, Runtime};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Command {
    id: String,
    revision: u64,
    connector_id: Source,
    connection_id: String,
    device_id: String,
    expires_at_ms: u64,
    operation: String,
    args: Value,
}

pub(super) type Reply = extern "C" fn(*mut c_void, i32, *const u8, usize);

extern "C" {
    fn yonder_apple_calendar_execute(
        read: bool,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
    fn yonder_apple_photos_execute(
        read: bool,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    fn yonder_apple_photos_image(args: *const c_char, context: *mut c_void, reply: Reply);
    #[cfg(target_os = "macos")]
    fn yonder_voice_memos_execute(
        operation: i32,
        args: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
    #[cfg(target_os = "macos")]
    fn yonder_notes_attachment(
        note: *const c_char,
        attachment: *const c_char,
        context: *mut c_void,
        reply: Reply,
    );
}

pub(super) extern "C" fn result_reply(
    context: *mut c_void,
    status: i32,
    bytes: *const u8,
    length: usize,
) {
    let sender =
        unsafe { Box::from_raw(context.cast::<async_runtime::Sender<Result<Value, String>>>()) };
    let result = match status {
        0 if !bytes.is_null() && length <= 180_000 => {
            // Native keeps the byte buffer alive during this callback.
            let input = unsafe { std::slice::from_raw_parts(bytes, length) };
            serde_json::from_slice(input).map_err(|_| "read_failed".into())
        }
        _ => Err(native_error(status).into()),
    };
    let _ = sender.try_send(result);
}

pub(super) fn native_error(status: i32) -> &'static str {
    match status {
        1 => "permission_denied",
        3 => "not_found",
        4 => "operation_failed",
        6 => "too_large",
        // 7 is the native `YonderAppleResult::AppleICloudOnly`: the asset exists, its pixels do not
        // exist locally. The read fallback and the server both need it as its own code.
        7 => "icloud_only",
        8 => "conflict",
        9 => "cancelled",
        10 => "unsupported_file",
        // The library has the asset but nothing readable could be produced for it.
        5 => "unavailable",
        _ => "read_failed",
    }
}

async fn execute_source(
    source: Source,
    operation: Operation,
    args: Value,
    cancelled: Arc<AtomicBool>,
    expires_at_ms: u64,
    selection: Option<Arc<Vec<u8>>>,
) -> Result<Value, String> {
    if let Operation::Confirmed(name) = operation {
        let bytes =
            super::confirmed::run(source, name, args, cancelled, expires_at_ms, selection).await?;
        let result: Value = serde_json::from_slice(&bytes).map_err(|_| "read_failed")?;
        if result.get("kind").and_then(Value::as_str) != Some(name) {
            return Err("read_failed".into());
        }
        return Ok(result);
    }
    if let Operation::Write(name) = operation {
        let native: super::writes::NativeWrite = match source {
            #[cfg(target_os = "ios")]
            Source::AppleAlarmsWrite => super::alarms::yonder_apple_alarms_write,
            Source::AppleContactsWrite => super::contacts::yonder_apple_contacts_write,
            Source::AppleRemindersWrite => super::reminders::yonder_apple_reminders_write,
            #[cfg(target_os = "macos")]
            Source::AppleNotesWrite => super::note_writes::yonder_apple_notes_write,
            Source::AppleMusicWrite => super::mac_automation::yonder_apple_music_write,
            #[cfg(target_os = "macos")]
            Source::AppleMailWrite => super::mac_automation::yonder_apple_mail_write,
            _ => return Err("unsupported_file".into()),
        };
        return super::writes::run(native, name, args, cancelled, expires_at_ms).await;
    }
    if source == Source::AppleAlarms {
        #[cfg(target_os = "ios")]
        return match operation {
            Operation::ClockRead(name) => super::alarms::read(Some(name), args).await,
            _ => super::alarms::read(None, args).await,
        };
        #[cfg(not(target_os = "ios"))]
        return Err("unsupported_file".into());
    }
    let read = operation == Operation::Read;
    if source == Source::AppleNotes {
        #[cfg(target_os = "macos")]
        return blocking(move || {
            if !super::can_read_granted(source) {
                return Err("permission_denied".into());
            }
            crate::selected_note::execute(read, &args)
        })
        .await;
        #[cfg(not(target_os = "macos"))]
        return Err("unsupported_file".into());
    }
    if source == Source::AppleContacts {
        return super::contacts::execute(read, args).await;
    }
    if source == Source::AppleVoiceMemos {
        #[cfg(target_os = "macos")]
        return blocking(move || {
            let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
            let (sender, mut receiver) = async_runtime::channel(1);
            let context = Box::into_raw(Box::new(sender)).cast();
            unsafe { yonder_voice_memos_execute(0, args.as_ptr(), context, result_reply) };
            receiver.try_recv().map_err(|_| "read_failed")?
        })
        .await;
        #[cfg(not(target_os = "macos"))]
        return Err("unsupported_file".into());
    }
    let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
    let (sender, mut receiver) = async_runtime::channel(1);
    let context = Box::into_raw(Box::new(sender)).cast();
    unsafe {
        match source {
            Source::AppleMusic => {
                super::mac_automation::yonder_apple_music_read(context, result_reply)
            }
            #[cfg(target_os = "macos")]
            Source::AppleMail => super::mac_automation::yonder_apple_mail_execute(
                read,
                args.as_ptr(),
                context,
                result_reply,
            ),
            #[cfg(not(target_os = "macos"))]
            Source::AppleMail => result_reply(context, 4, std::ptr::null(), 0),
            Source::AppleReminders => super::reminders::yonder_apple_reminders_execute(
                read,
                args.as_ptr(),
                context,
                result_reply,
            ),
            Source::AppleCalendar => {
                yonder_apple_calendar_execute(read, args.as_ptr(), context, result_reply)
            }
            Source::ApplePhotos => {
                yonder_apple_photos_execute(read, args.as_ptr(), context, result_reply)
            }
            Source::AppleFiles
            | Source::AppleLocation
            | Source::AppleNotes
            | Source::AppleVoiceMemos
            | Source::AppleContacts
            | Source::AppleContactsWrite
            | Source::AppleRemindersWrite
            | Source::AppleNotesWrite
            | Source::AppleMusicWrite
            | Source::AppleMailWrite
            | Source::AppleAlarms
            | Source::AppleAlarmsWrite => unreachable!(),
        }
    }
    receiver.recv().await.ok_or("read_failed")?
}

// The device sends one bounded attachment frame. The native buffer is valid during the callback.
pub(super) fn attachment_frame(
    status: i32,
    bytes: *const u8,
    length: usize,
) -> Result<Vec<u8>, String> {
    if status == 0 && !bytes.is_null() && length <= 20 * 1024 * 1024 + 4100 {
        Ok(unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec())
    } else {
        Err(native_error(status).into())
    }
}

async fn export_photo(args: Value) -> Result<Vec<u8>, String> {
    extern "C" fn copy(context: *mut c_void, status: i32, bytes: *const u8, length: usize) {
        let sender = unsafe {
            Box::from_raw(context.cast::<async_runtime::Sender<Result<Vec<u8>, String>>>())
        };
        let _ = sender.try_send(attachment_frame(status, bytes, length));
    }

    let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
    let (sender, mut receiver) = async_runtime::channel(1);
    let context = Box::into_raw(Box::new(sender)).cast();
    unsafe { yonder_apple_photos_image(args.as_ptr(), context, copy) };
    receiver.recv().await.ok_or("read_failed")?
}

#[cfg(target_os = "macos")]
fn export_macos_file(source: Source, operation: Operation, args: Value) -> Result<Vec<u8>, String> {
    extern "C" fn copy(context: *mut c_void, status: i32, bytes: *const u8, length: usize) {
        unsafe {
            *context.cast::<Result<Vec<u8>, String>>() = attachment_frame(status, bytes, length)
        };
    }

    let mut result: Result<Vec<u8>, String> = Err("read_failed".into());
    let context = (&mut result as *mut Result<Vec<u8>, String>).cast();
    if source == Source::AppleNotes {
        let note = CString::new(args["id"].as_str().ok_or("operation_failed")?)
            .map_err(|_| "operation_failed")?;
        let attachment = CString::new(args["attachmentId"].as_str().ok_or("operation_failed")?)
            .map_err(|_| "operation_failed")?;
        unsafe { yonder_notes_attachment(note.as_ptr(), attachment.as_ptr(), context, copy) };
    } else {
        let args = CString::new(args.to_string()).map_err(|_| "operation_failed")?;
        unsafe {
            yonder_voice_memos_execute(
                if operation == Operation::Transcribe {
                    2
                } else {
                    1
                },
                args.as_ptr(),
                context,
                copy,
            )
        };
    }
    result
}

async fn export_source(
    source: Source,
    operation: Operation,
    args: Value,
    cancelled: Arc<AtomicBool>,
    expires_at_ms: u64,
    selection: Option<Arc<Vec<u8>>>,
) -> Result<Vec<u8>, String> {
    if let Operation::Confirmed(name) = operation {
        return super::confirmed::run(source, name, args, cancelled, expires_at_ms, selection)
            .await;
    }
    if source == Source::ApplePhotos {
        return export_photo(args).await;
    }
    #[cfg(target_os = "macos")]
    return blocking(move || export_macos_file(source, operation, args)).await;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = operation;
        Err("unsupported_file".into())
    }
}

pub(super) fn expired(ms: u64) -> bool {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(true, |now| now.as_millis() >= ms.into())
}

async fn perform<R: Runtime, T, Work, ResultFuture>(
    app: AppHandle<R>,
    context: Context,
    command: Command,
    binary: bool,
    work: Work,
) -> Result<T, String>
where
    Work: FnOnce(
        Source,
        Operation,
        Value,
        Arc<AtomicBool>,
        u64,
        Option<Arc<Vec<u8>>>,
    ) -> ResultFuture,
    ResultFuture: std::future::Future<Output = Result<T, String>>,
{
    let source = command.connector_id;
    let id = command.id;
    let revision = command.revision;
    let operation = operation_kind(source, &command.operation)?;
    if operation.binary() != binary
        || !valid_args(source, operation, &command.args)
        || id.is_empty()
        || id.len() > 128
    {
        return Err("operation_failed".into());
    }
    if command.device_id != context.device_id || expired(command.expires_at_ms) {
        return Err("cancelled".into());
    }
    let state = app.state::<AppleResources>();
    let cancelled = Arc::new(AtomicBool::new(false));
    let selection = {
        let mut store = state.store.lock().map_err(|_| "read_failed")?;
        let grant = store.grant_for(&context, &command.connection_id)?;
        if grant.revision != revision
            || grant.connector_id != source.id()
            || store.running.contains_key(&id)
        {
            return Err("permission_denied".into());
        }
        #[cfg(target_os = "ios")]
        let selection = if source == Source::AppleFiles {
            Some(
                state
                    .directory()?
                    .selection(&grant)
                    .ok_or("permission_denied")?,
            )
        } else {
            None
        };
        #[cfg(not(target_os = "ios"))]
        let selection = None;
        store
            .running
            .insert(id.clone(), (grant.connection_id, cancelled.clone()));
        selection
    };
    let mut args = command.args;
    if matches!(source, Source::AppleAlarms | Source::AppleAlarmsWrite) {
        args["_alarmAccount"] = Value::String(context.owner_id.clone());
    }
    let result = work(
        source,
        operation,
        args,
        cancelled.clone(),
        command.expires_at_ms,
        selection,
    )
    .await;
    let still_allowed =
        blocking(move || Ok(source == Source::AppleFiles || can_read(source))).await;
    let mut store = state.store.lock().map_err(|_| "read_failed")?;
    store.running.remove(&id);
    if cancelled.load(Ordering::SeqCst) || expired(command.expires_at_ms) {
        return Err("cancelled".into());
    }
    if store.grant_for(&context, &command.connection_id)?.revision != revision || !still_allowed? {
        return Err("permission_denied".into());
    }
    #[cfg(target_os = "ios")]
    if source == Source::AppleFiles
        && result
            .as_ref()
            .err()
            .is_some_and(|e| e == "permission_denied")
    {
        state.invalidate_ready();
        state.directory()?.revoke(&command.connection_id);
        store.cancel_connection(Some(&command.connection_id));
        store.allowed.remove(&command.connection_id);
    }
    result
}

#[tauri::command]
pub(super) async fn execute<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    command: Command,
) -> Result<Value, String> {
    #[cfg(target_os = "ios")]
    if command.connector_id == Source::AppleLocation {
        let local = context.device_id.clone();
        let target = command.device_id.clone();
        return perform(
            app,
            context,
            command,
            false,
            move |_, _, args, cancelled, expires, _| async move {
                super::location::read(&local, &target, &args, &cancelled, expires).await
            },
        )
        .await;
    }
    perform(app, context, command, false, execute_source).await
}

#[tauri::command]
pub(super) async fn execute_attachment<R: Runtime>(
    app: AppHandle<R>,
    context: Context,
    command: Command,
) -> Result<Response, String> {
    // A picture and an audio file travel the same channel: a staged upload, then a receipt the
    // server binds to this command. macOS and iOS prompts both run the photo reader.
    perform(app, context, command, true, export_source)
        .await
        .map(Response::new)
}

#[tauri::command]
pub(super) fn cancel<R: Runtime>(app: AppHandle<R>, command_id: String) {
    if let Ok(store) = app.state::<AppleResources>().store.lock() {
        if let Some((_, flag)) = store.running.get(&command_id) {
            flag.store(true, Ordering::SeqCst);
        }
    }
}

#[cfg(test)]
#[path = "command_tests.rs"]
mod tests;
