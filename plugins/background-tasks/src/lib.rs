use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime, WebviewWindow,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_background_tasks);

struct BackgroundTasks<R: Runtime>(PluginHandle<R>);

#[derive(Deserialize, Serialize)]
struct Stage {
    id: String,
    number: u16,
    data: String,
}

#[derive(Deserialize, Serialize)]
struct Part {
    number: u16,
    url: String,
}

#[derive(Deserialize, Serialize)]
struct Relay {
    url: String,
    headers: std::collections::HashMap<String, String>,
    count: u16,
}

#[derive(Deserialize, Serialize)]
struct Run {
    id: String,
    parts: Vec<Part>,
    chinese: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    relay: Option<Relay>,
}

#[derive(Deserialize, Serialize)]
struct Cancel {
    id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Ok,
    Expired,
    Failed,
    Cancelled,
    Unsupported,
}

#[derive(Deserialize, Serialize)]
struct Receipt {
    status: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<String>,
}

// Native handlers own validation, file lifetime and network policy. Never propagate
// transport error text to the WebView: it may contain a signed destination.
async fn dispatch<R: Runtime>(
    window: WebviewWindow<R>,
    command: &str,
    request: impl Serialize,
) -> Result<Receipt, &'static str> {
    if window.label() != "main" {
        return Err("background_window_not_allowed");
    }
    window
        .state::<BackgroundTasks<R>>()
        .0
        .run_mobile_plugin_async(command, request)
        .await
        .map_err(|_| "background_task_failed")
}

#[tauri::command]
async fn stage<R: Runtime>(
    window: WebviewWindow<R>,
    request: Stage,
) -> Result<Receipt, &'static str> {
    dispatch(window, "stage", request).await
}

#[tauri::command]
async fn run<R: Runtime>(window: WebviewWindow<R>, request: Run) -> Result<Receipt, &'static str> {
    dispatch(window, "run", request).await
}

#[tauri::command]
async fn cancel<R: Runtime>(
    window: WebviewWindow<R>,
    request: Cancel,
) -> Result<Receipt, &'static str> {
    dispatch(window, "cancel", request).await
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("background-tasks")
        .invoke_handler(tauri::generate_handler![stage, run, cancel])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let handle =
                api.register_android_plugin("net.yonder.backgroundtasks", "BackgroundTasksPlugin")?;
            #[cfg(target_os = "ios")]
            let handle = api.register_ios_plugin(init_plugin_background_tasks)?;
            app.manage(BackgroundTasks(handle));
            Ok(())
        })
        .build()
}

// Device media paths are resolved by Rust from owner-bound handles. Deliberately
// not a webview command: callers cannot provide filesystem paths through IPC.
pub fn device_media<R: Runtime>(
    app: &tauri::AppHandle<R>,
    request: impl Serialize,
) -> Result<Option<String>, &'static str> {
    let receipt: Receipt = app
        .state::<BackgroundTasks<R>>()
        .0
        .run_mobile_plugin("deviceMedia", request)
        .map_err(|_| "media_unavailable")?;
    match receipt.status {
        Status::Ok => Ok(receipt.body),
        Status::Cancelled | Status::Expired => Err("cancelled"),
        Status::Unsupported => Err("media_unavailable"),
        Status::Failed => Err("conversion_failed"),
    }
}
