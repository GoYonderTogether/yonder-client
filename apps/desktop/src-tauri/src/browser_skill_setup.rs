use super::{
    active_grant, choices, identifier, main, profiles, scan_profiles, BrowserSkillState, Bsk,
    Engine, LocalFilesState,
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
            Ok(cli) => {
                #[cfg(windows)]
                if cli.daemon().is_none() { let _ = cli.start_daemon(); }
                let daemon = cli.daemon();
                // Only a successful lookup can establish that no extension is connected.
                let rows = if daemon.as_ref().is_some_and(|service| service.compatible()) {
                    scan_profiles(&cli)?
                } else {
                    Default::default()
                };
                ("ready", daemon, rows)
            }
            Err("unavailable") => ("unavailable", None, Default::default()),
            Err(_) => ("missing", None, Default::default()),
        };
        let selections = choices(&app, &expected.0, &rows.profiles);
        let grants = app.state::<LocalFilesState>();
        let grants = grants.lock().map_err(|_| "read_failed")?;
        if super::browser_grant(&grants, &expected.0).as_ref() != Some(&expected.1) {
            return Err("permission_denied".into());
        }
        // An offline preference keeps the switch from offering another identity
        // as a first-time selection. Only a live match enters executable state.
        let saved = grants.browser_profiles.get(&expected.1);
        let switches: Vec<_> = [Engine::Chrome, Engine::Edge].into_iter().filter_map(|engine| {
            let active = selections.iter().find(|s| s.profile.engine == engine);
            let id = active.map(|s| &s.profile.id)
                .or_else(|| saved?.get(engine.provider().id()).filter(|s| super::persistent_id(s)))?;
            Some(json!({"engine":engine, "id":id, "privateMode":active.is_some_and(|s| s.private)}))
        }).collect();
        let choice = selections.last();
        Ok(json!({"selections":switches, "selected":choice.as_ref().map_or(json!("builtin"), |selected| json!(selected.profile.engine)),
            "browserId":choice.as_ref().map(|selected| &selected.profile.id),
            "privateMode":choice.as_ref().map(|selected| selected.private),"cliStatus":status,
            "daemonRunning":daemon.is_some(),"daemonVersion":daemon.as_ref().map(|service| &service.version),
            "daemonCompatible":daemon.as_ref().map(|service| service.compatible()),"profiles":rows.profiles,
            "incompatibleEngines":rows.incompatible, "unavailableEngines":rows.unavailable}))
    }).await.map_err(|_| "operation_failed")?
}

#[tauri::command]
pub async fn task_browser_connect(
    window: WebviewWindow,
    engine: String,
    open_store: Option<bool>,
    another_profile: Option<bool>,
) -> Result<(), String> {
    main(&window)?;
    let engine = Engine::parse(&engine).ok_or("permission_denied")?;
    let app = window.app_handle().clone();
    let expected = active_grant(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let cli = Bsk::installed(&app)?;
        cli.start_daemon()?;
        let open = open_store == Some(true)
            && (another_profile == Some(true) || needs_store(&scan_profiles(&cli)?, engine)?);
        if active_grant(&app)? != expected {
            return Err("permission_denied".into());
        }
        if open { open_extension_store(engine)?; }
        Ok(())
    })
    .await
    .map_err(|_| "operation_failed")?
}

// A live profile can arrive while the user is deciding to install. A failed
// probe is not evidence of a missing extension.
fn needs_store(scan: &super::ProfileScan, engine: Engine) -> Result<bool, &'static str> {
    if scan.profiles.iter().any(|p| p.engine == engine) {
        return Ok(false);
    }
    if scan.unavailable.contains(&engine) && !scan.incompatible.contains(&engine) {
        return Err("browser_disconnected");
    }
    Ok(true)
}

#[test]
fn only_offer_the_store_for_a_missing_or_outdated_extension() {
    let scan = super::parse_profiles(&[
        json!({"browser_name":"Chrome","instance_id":"live","extension_version":"0.7.1"}),
        json!({"browser_name":"Edge","instance_id":"old","extension_version":"0.4.9"}),
    ]);
    assert_eq!(needs_store(&scan, Engine::Chrome), Ok(false));
    assert_eq!(needs_store(&scan, Engine::Edge), Ok(true));
    assert_eq!(needs_store(&Default::default(), Engine::Chrome), Ok(true));
    let hung = super::parse_profiles(&[
        json!({"browser_name":"Edge","instance_id":"lost","unresponsive":true,"extension_version":"0.7.1"}),
    ]);
    assert_eq!(needs_store(&hung, Engine::Edge), Err("browser_disconnected"));
}

#[tauri::command]
pub async fn task_browser_select_engine(
    window: WebviewWindow,
    engine: String,
    browser_id: Option<String>,
    private_mode: Option<bool>,
    disconnect: Option<bool>,
) -> Result<(), String> {
    main(&window)?;
    let app = window.app_handle().clone();
    let (active, expected) = active_grant(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let engine = Engine::parse(&engine).ok_or("permission_denied")?;
        let choice = if disconnect == Some(true) {
            None
        } else {
            let browser_id = browser_id
                .as_deref()
                .and_then(identifier)
                .ok_or("permission_denied")?;
            let profile = profiles(&Bsk::installed(&app)?)?
                .into_iter()
                .find(|profile| profile.id == browser_id && profile.engine == engine)
                .ok_or("browser_disconnected")?;
            Some((profile, private_mode.ok_or("permission_denied")?))
        };
        // Serialize the preference with the existing grant under its own lock.
        let file = crate::local_files::grant_file(&app)?;
        {
            let grants = app.state::<LocalFilesState>();
            let mut grants = grants.lock().map_err(|_| "read_failed")?;
            let state = app.state::<BrowserSkillState>();
            let mut state = state.lock().map_err(|_| "read_failed")?;
            state.update(&mut grants, &file, active, expected, engine, choice)?;
        }
        crate::task_browser::grants_changed(&app);
        Ok(())
    })
    .await
    .map_err(|_| "operation_failed")?
}

// A store opened in the default browser may install into a different browser.
fn open_extension_store(engine: Engine) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("/usr/bin/open")
        .args([
            "-b",
            match engine {
                Engine::Chrome => "com.google.Chrome",
                Engine::Edge => "com.microsoft.edgemac",
            },
            engine.store(),
        ])
        .status()
        .map(|status| status.success());

    #[cfg(windows)]
    let result = {
        let executable = match engine {
            Engine::Chrome => r"Google\Chrome\Application\chrome.exe",
            Engine::Edge => r"Microsoft\Edge\Application\msedge.exe",
        };
        let path = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(|root| std::path::PathBuf::from(root).join(executable))
            .find(|path| path.is_absolute() && path.is_file())
            .ok_or("operation_failed")?;
        std::process::Command::new(path)
            .arg(engine.store())
            .spawn()
            .map(|_| true)
    };

    match result {
        Ok(true) => Ok(()),
        _ => Err("operation_failed".into()),
    }
}
