mod avatar;
#[cfg(target_os = "macos")]
mod screen;
mod edge;
mod edge_engine;
mod model;
#[doc(hidden)]
pub mod persistence;
mod wav;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod capture;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod capture_clock;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod desktop;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod lifecycle;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod pcm;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod preview_pcm;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod system_audio;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod upload;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod upload_http;

pub use model::{RecorderInput, RecorderInputs, RecorderState, Recording, Segment};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, WebviewWindow,
};

#[cfg(any(target_os = "android", target_os = "ios"))]
struct MobileRecorder<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_meeting_recorder);

fn main_window<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("meeting_window_not_allowed".into());
    }
    Ok(())
}

#[tauri::command]
async fn set_owner<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: Option<String>,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let state: RecorderState =
            mobile(&app, "setOwner", serde_json::json!({ "ownerId": owner_id }))?;
        edge::owner(&app, owner_id, state.active_id.is_some());
        return Ok(state);
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        app.state::<upload::UploadQueue>()
            .retain_owner(owner_id.as_deref());
        let state = app
            .state::<desktop::DesktopRecorder>()
            .set_owner(owner_id.clone())?;
        edge::owner(&app, owner_id, state.active_id.is_some());
        lifecycle::sync_tray(&app, state.active_id.is_some());
        Ok(state)
    }
}

#[tauri::command]
async fn get_state<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    history_revision: Option<u64>,
    known_active: Option<model::KnownActive>,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (history_revision, known_active);
        let state: RecorderState =
            mobile(&app, "getState", serde_json::json!({ "ownerId": owner_id }))?;
        edge::observe(&app, state.active_id.is_some());
        return Ok(state);
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app
            .state::<desktop::DesktopRecorder>()
            .poll_state(owner_id, history_revision, known_active)?;
        edge::observe(&app, state.active_id.is_some());
        lifecycle::sync_tray(&app, state.active_id.is_some());
        Ok(state)
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn request_microphone<R: Runtime>(window: WebviewWindow<R>) -> Result<bool, String> {
    main_window(&window)?;
    window
        .state::<MobileRecorder<R>>()
        .0
        .run_mobile_plugin_async("requestMicrophone", serde_json::json!({}))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn start<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    title: String,
    conversation_id: Option<String>,
    separate_speakers: Option<bool>,
    transport_mode: Option<String>,
    backup: Option<model::BackupSource>,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    let separate_speakers = separate_speakers.unwrap_or_default();
    if transport_mode
        .as_deref()
        .is_some_and(|mode| !matches!(mode, "live" | "record"))
        || (transport_mode.is_some() && conversation_id.is_none())
    {
        return Err("meeting_invalid_transport".into());
    }
    if let Some(backup) = &backup {
        if transport_mode.as_deref() != Some("record") {
            return Err("meeting_invalid_transport".into());
        }
        model::valid_key(&backup.meeting_id)?;
        model::valid_key(&backup.source_id)?;
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        if let Some(id) = &conversation_id {
            model::valid_key(id)?;
        }
        return mobile(
            &app,
            "start",
            serde_json::json!({
                "ownerId": owner_id,
                "title": title,
                "conversationId": conversation_id,
                "separateSpeakers": separate_speakers,
                "transportMode": transport_mode,
                "backup": backup
            }),
        );
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app
            .state::<desktop::DesktopRecorder>()
            .start_for_conversation(
                owner_id,
                title,
                conversation_id,
                separate_speakers,
                transport_mode,
                backup,
            )?;
        lifecycle::sync_tray(&app, true);
        Ok(state)
    }
}

#[tauri::command]
async fn stop<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    return mobile(
        &app,
        "stop",
        serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id }),
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app
            .state::<desktop::DesktopRecorder>()
            .stop(owner_id, recording_id)?;
        lifecycle::sync_tray(&app, false);
        Ok(state)
    }
}

#[tauri::command]
async fn pause<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    return mobile(
        &app,
        "pause",
        serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id }),
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .pause(owner_id, recording_id)
}

#[tauri::command]
async fn resume<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    return mobile(
        &app,
        "resume",
        serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id }),
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .resume(owner_id, recording_id)
}

#[tauri::command]
async fn list_inputs<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<model::RecorderInputs, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    return mobile(
        &app,
        "listInputs",
        serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id }),
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .list_inputs(owner_id, recording_id)
}

// Only the current native recorder may use a thumbnail. No upload or persistence.
// Keep the binary payload bounded before crossing the mobile JSON bridge.
#[tauri::command]
async fn set_avatar<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    conversation_id: String,
    avatar: Vec<u8>,
) -> Result<bool, String> {
    main_window(&window)?;
    model::valid_key(&owner_id)?;
    model::valid_key(&recording_id)?;
    model::valid_key(&conversation_id)?;
    if avatar.len() > 1900
        || (!avatar.is_empty()
            && (!avatar.starts_with(&[0xff, 0xd8, 0xff]) || !avatar.ends_with(&[0xff, 0xd9])))
    {
        return Ok(false);
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        #[derive(serde::Deserialize)]
        struct Response {
            accepted: bool,
        }
        let response: Response = mobile(
            &app,
            "setAvatar",
            serde_json::json!({
                "ownerId": owner_id,
                "recordingId": recording_id,
                "conversationId": conversation_id,
                "avatar": avatar
            }),
        )
        .map_err(|_| "meeting_avatar_unavailable".to_owned())?;
        Ok(response.accepted)
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
async fn set_input<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    input_id: String,
) -> Result<RecorderState, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    return mobile(
        &app,
        "setInput",
        serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id, "inputId": input_id }),
    );
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .set_input(owner_id, recording_id, input_id)
}

/// Called by the updater before relaunching, so the user can continue their saved recording.
#[tauri::command]
async fn interrupt_for_restart<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    restore: Option<bool>,
) -> Result<(), String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (&app, restore);
        return Ok(());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let recorder = app.state::<desktop::DesktopRecorder>();
        recorder.interrupt_for_restart(restore.unwrap_or_default())?;
        lifecycle::sync_tray(&app, recorder.is_recording());
        Ok(())
    }
}

#[tauri::command]
async fn read_audio<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    segment_index: usize,
) -> Result<tauri::ipc::Response, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        #[derive(serde::Deserialize)]
        struct Audio {
            bytes: Vec<u8>,
        }
        let audio: Audio = mobile(
            &app,
            "readAudio",
            serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id, "segmentIndex": segment_index }),
        )?;
        Ok(tauri::ipc::Response::new(audio.bytes))
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .read_audio(owner_id, recording_id, segment_index)
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn read_preview_audio<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    reader_id: String,
    release: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    main_window(&window)?;
    model::valid_key(&reader_id)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        #[derive(serde::Deserialize)]
        struct Audio {
            bytes: Vec<u8>,
        }
        let audio: Audio = mobile(
            &app,
            "readPreviewAudio",
            serde_json::json!({
                "ownerId": owner_id, "recordingId": recording_id, "readerId": reader_id,
                "release": release.unwrap_or_default(),
            }),
        )?;
        Ok(tauri::ipc::Response::new(audio.bytes))
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    app.state::<desktop::DesktopRecorder>()
        .read_preview_audio(
            owner_id,
            recording_id,
            reader_id,
            release.unwrap_or_default(),
        )
        .map(tauri::ipc::Response::new)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn mobile<R: Runtime, T: serde::de::DeserializeOwned>(
    app: &AppHandle<R>,
    command: &str,
    args: serde_json::Value,
) -> Result<T, String> {
    app.state::<MobileRecorder<R>>()
        .0
        .run_mobile_plugin(command, args)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn configure_upload<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    base_url: String,
    access_token: String,
) -> Result<(), String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        app.state::<upload::UploadQueue>()
            .configure(owner_id, base_url, access_token)?;
        lifecycle::sync_tray(&app, app.state::<desktop::DesktopRecorder>().is_recording());
        return Ok(());
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    Err("meeting_upload_unsupported".into())
}

#[tauri::command]
async fn get_upload_jobs<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
) -> Result<serde_json::Value, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    return serde_json::to_value(app.state::<upload::UploadQueue>().jobs(owner_id)?)
        .map_err(|_| "meeting_upload_unavailable".into());
    #[cfg(any(target_os = "android", target_os = "ios"))]
    Err("meeting_upload_unsupported".into())
}

#[tauri::command]
async fn queue_upload<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    conversation_id: String,
) -> Result<(), String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    return app
        .state::<upload::UploadQueue>()
        .enqueue(owner_id, recording_id, conversation_id);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    Err("meeting_upload_unsupported".into())
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    build(None, None)
}

/// Let the desktop host own the recording menu when its shared tray has been created.
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub fn init_with_host_tray<R: Runtime>(tray_id: &'static str) -> TauriPlugin<R> {
    build(None, Some(tray_id))
}

#[cfg(target_os = "macos")]
fn set_recording_activity(active: bool) {
    extern "C" {
        fn yonder_recording_activity(active: bool);
    }
    // Prevent macOS App Nap and idle sleep from throttling background recording capture/preview.
    unsafe { yonder_recording_activity(active) }
}

#[tauri::command]
async fn remove_local_recording<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<bool, String> {
    main_window(&window)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        #[derive(serde::Deserialize)]
        struct Release {
            removed: bool,
        }
        let result: Release = mobile(
            &app,
            "removeLocalRecording",
            serde_json::json!({ "ownerId": owner_id, "recordingId": recording_id }),
        )?;
        Ok(result.removed)
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        app.state::<desktop::DesktopRecorder>()
            .remove_ended(owner_id, recording_id)
    }
}

#[tauri::command]
async fn remove_system_audio_recording<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
) -> Result<bool, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        return app
            .state::<system_audio::SystemAudioRecorder>()
            .remove_ended(owner_id, recording_id);
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, owner_id, recording_id);
        Ok(false)
    }
}

#[tauri::command]
async fn system_audio_supported<R: Runtime>(
    window: WebviewWindow<R>,
) -> Result<bool, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    return Ok(system_audio::supported());
    #[cfg(any(target_os = "android", target_os = "ios"))]
    Ok(false)
}

#[tauri::command]
async fn system_audio_start<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    meeting_id: String,
    source_id: String,
    title: String,
    conversation_id: String,
    first_segment_index: Option<usize>,
) -> Result<serde_json::Value, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app.state::<system_audio::SystemAudioRecorder>().start(
            owner_id,
            meeting_id,
            source_id,
            title,
            conversation_id,
            first_segment_index.unwrap_or(0),
        )?;
        return serde_json::to_value(state).map_err(|_| "system_audio_unavailable".into());
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (
            app,
            owner_id,
            meeting_id,
            source_id,
            title,
            conversation_id,
            first_segment_index,
        );
        Err("system_audio_unsupported".into())
    }
}

#[tauri::command]
async fn system_audio_stop<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
) -> Result<serde_json::Value, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app
            .state::<system_audio::SystemAudioRecorder>()
            .stop(owner_id)?;
        return serde_json::to_value(state).map_err(|_| "system_audio_unavailable".into());
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, owner_id);
        Err("system_audio_unsupported".into())
    }
}

#[tauri::command]
async fn system_audio_state<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
) -> Result<serde_json::Value, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let state = app
            .state::<system_audio::SystemAudioRecorder>()
            .state(owner_id)?;
        return serde_json::to_value(state).map_err(|_| "system_audio_unavailable".into());
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, owner_id);
        Err("system_audio_unsupported".into())
    }
}

#[tauri::command]
async fn read_system_audio<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    segment_index: usize,
) -> Result<tauri::ipc::Response, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    return app
        .state::<system_audio::SystemAudioRecorder>()
        .read_audio(owner_id, recording_id, segment_index)
        .map(tauri::ipc::Response::new);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, owner_id, recording_id, segment_index);
        Err("system_audio_unsupported".into())
    }
}

#[tauri::command]
async fn read_system_preview_audio<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    reader_id: String,
    release: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    main_window(&window)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    return app
        .state::<system_audio::SystemAudioRecorder>()
        .read_preview_audio(owner_id, recording_id, reader_id, release.unwrap_or_default())
        .map(tauri::ipc::Response::new);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, owner_id, recording_id, reader_id, release);
        Err("system_audio_unsupported".into())
    }
}

/// Reads the actual native end-recording control state for host integration checks.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn recording_indicator<R: Runtime>(app: &AppHandle<R>) -> Option<bool> {
    lifecycle::recording_indicator(app)
}

/// Host-selected private storage, used by the isolated native acceptance app.
pub fn init_with_directory<R: Runtime>(directory: std::path::PathBuf) -> TauriPlugin<R> {
    build(Some(directory), None)
}

fn build<R: Runtime>(
    directory: Option<std::path::PathBuf>,
    host_tray: Option<&'static str>,
) -> TauriPlugin<R> {
    Builder::new("meeting-recorder")
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            screen::screen_open,
            #[cfg(target_os = "macos")]
            screen::screen_frame,
            #[cfg(target_os = "macos")]
            screen::screen_auto_frame,
            #[cfg(target_os = "macos")]
            screen::screen_set_auto_capture,
            #[cfg(target_os = "macos")]
            screen::screen_record_start,
            #[cfg(target_os = "macos")]
            screen::screen_record_stop,
            #[cfg(target_os = "macos")]
            screen::screen_record_read,
            #[cfg(target_os = "macos")]
            screen::screen_record_discard,
            #[cfg(target_os = "macos")]
            screen::screen_close,
            system_audio_supported,
            system_audio_start,
            system_audio_stop,
            system_audio_state,
            read_system_audio,
            read_system_preview_audio,
            remove_system_audio_recording,
            remove_local_recording,
            edge::edge_status,
            edge::edge_start,
            edge::edge_feed,
            edge::edge_stop,
            edge::edge_transcribe,
            set_owner,
            get_state,
            #[cfg(target_os = "android")]
            request_microphone,
            start,
            stop,
            pause,
            resume,
            list_inputs,
            set_input,
            set_avatar,
            avatar::read_avatar,
            interrupt_for_restart,
            read_audio,
            read_preview_audio,
            configure_upload,
            get_upload_jobs,
            queue_upload
        ])
        .setup(move |app, _api| {
            app.manage(edge::Edge::new(
                directory
                    .as_ref()
                    .map(|dir| dir.with_file_name("device-models")),
            ));
            #[cfg(target_os = "android")]
            app.manage(MobileRecorder(_api.register_android_plugin(
                "net.yonder.meetingrecorder",
                "MeetingRecorderPlugin",
            )?));
            #[cfg(target_os = "ios")]
            app.manage(MobileRecorder(
                _api.register_ios_plugin(init_plugin_meeting_recorder)?,
            ));
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let root = directory
                    .unwrap_or(app.path().app_local_data_dir()?.join("meeting-recordings"));
                let handle = app.clone();
                let recorder =
                    desktop::DesktopRecorder::with_state_listener(root.clone(), move |active| {
                        #[cfg(target_os = "macos")]
                        set_recording_activity(active);
                        let target = handle.clone();
                        // Enqueue, never wait for the main thread from the recorder worker.
                        let _ = handle
                            .run_on_main_thread(move || lifecycle::sync_tray(&target, active));
                    })?;
                let upload_handle = app.clone();
                app.manage(system_audio::SystemAudioRecorder::new(root.clone())?);
                app.manage(upload::UploadQueue::new(
                    root,
                    recorder.clone(),
                    move || {
                        let target = upload_handle.clone();
                        let _ = upload_handle.run_on_main_thread(move || {
                            lifecycle::sync_tray(
                                &target,
                                target.state::<desktop::DesktopRecorder>().is_recording(),
                            )
                        });
                    },
                )?);
                app.manage(recorder);
                if host_tray.is_none() {
                    lifecycle::setup_tray(app)?;
                }
            }
            Ok(())
        })
        .on_event(move |_app, _event| {
            if matches!(
                _event,
                tauri::RunEvent::Resumed
                    | tauri::RunEvent::WindowEvent {
                        event: tauri::WindowEvent::Focused(true),
                        ..
                    }
            ) {
                edge::wake(_app);
            }
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                // The host's setup runs before Ready. Create a recovery menu only if it failed.
                if let (Some(tray_id), tauri::RunEvent::Ready) = (host_tray, _event) {
                    if _app.tray_by_id(tray_id).is_none() && lifecycle::setup_tray(_app).is_ok() {
                        lifecycle::sync_tray(
                            _app,
                            _app.state::<desktop::DesktopRecorder>().is_recording(),
                        );
                    }
                }
                lifecycle::on_event(_app, _event);
            }
        })
        .build()
}
