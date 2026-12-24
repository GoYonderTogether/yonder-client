use super::{
    active_grant, chosen, identifier, main, profiles, BrowserSkillState, Bsk, Engine,
    LocalFilesState, Selection,
};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

#[tauri::command]
pub async fn task_browser_engines(window: WebviewWindow) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    let expected = active_grant(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (status, daemon, rows) = match Bsk::installed(&app) {
            Ok(cli) => ("ready", cli.daemon(), profiles(&cli).unwrap_or_default()),
            Err("unavailable") => ("incompatible", None, Vec::new()),
            Err(_) => ("missing", None, Vec::new()),
        };
        if active_grant(&app)? != expected {
            return Err("permission_denied".into());
        }
        let choice = chosen(&app, &expected.0);
        Ok(json!({"selected":choice.as_ref().map_or(json!("builtin"), |selected| json!(selected.profile.engine)),
            "browserId":choice.as_ref().map(|selected| &selected.profile.id),
            "privateMode":choice.as_ref().map(|selected| selected.private),"cliStatus":status,
            "daemonRunning":daemon.is_some(),"daemonVersion":daemon.as_ref().map(|service| &service.version),
            "daemonCompatible":daemon.as_ref().map(|service| service.compatible()),"profiles":rows}))
    }).await.map_err(|_| "operation_failed")?
}

#[tauri::command]
pub async fn task_browser_connect(
    window: WebviewWindow,
    engine: String,
    open_store: Option<bool>,
) -> Result<(), String> {
    main(&window)?;
    let engine = Engine::parse(&engine).ok_or("permission_denied")?;
    let app = window.app_handle().clone();
    let expected = active_grant(&app)?;
    if open_store == Some(true) {
        use tauri_plugin_opener::OpenerExt;
        return app
            .opener()
            .open_url(engine.store(), None::<&str>)
            .map_err(|_| "operation_failed".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let cli = Bsk::installed(&app)?;
        if active_grant(&app)? != expected {
            return Err("permission_denied".into());
        }
        cli.start_daemon().map_err(str::to_owned)
    })
    .await
    .map_err(|_| "operation_failed")?
}

#[tauri::command]
pub async fn task_browser_select_engine(
    window: WebviewWindow,
    engine: String,
    browser_id: Option<String>,
    private_mode: Option<bool>,
) -> Result<(), String> {
    main(&window)?;
    let app = window.app_handle().clone();
    let (active, expected) = active_grant(&app)?;
    if engine == "builtin" {
        app.state::<BrowserSkillState>()
            .lock()
            .map_err(|_| "read_failed")?
            .selected = None;
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let engine = Engine::parse(&engine).ok_or("permission_denied")?;
        let browser_id = browser_id
            .as_deref()
            .and_then(identifier)
            .ok_or("permission_denied")?;
        let profile = profiles(&Bsk::installed(&app)?)?
            .into_iter()
            .find(|profile| profile.id == browser_id && profile.engine == engine)
            .ok_or("browser_disconnected")?;
        let selection = Selection {
            context: active,
            profile,
            private: private_mode.unwrap_or(true),
        };
        // Discovery can take seconds. Hold the grant lock through the write, in revoke's order.
        let grants = app.state::<LocalFilesState>();
        let grants = grants.lock().map_err(|_| "read_failed")?;
        let state = app.state::<BrowserSkillState>();
        let mut state = state.lock().map_err(|_| "read_failed")?;
        state.select(&grants, expected, selection)
    })
    .await
    .map_err(|_| "operation_failed")?
}
