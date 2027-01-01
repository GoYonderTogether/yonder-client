use super::{
    active_grant, choices, main, profiles, scan_profiles, BrowserSkillState, Bsk, Engine,
    LocalFilesState,
};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

// BrowserSkill 0.7.1 manifest minimum_chrome_version.
const MIN_CHROMIUM_MAJOR: u32 = 125;

fn parse_major_version(version: &str) -> Option<u32> {
    version
        .trim()
        .split('.')
        .next()
        .and_then(|part| part.parse::<u32>().ok())
}

fn browser_version_entry(engine: Engine, name: &str, version: Option<String>) -> Value {
    let version = version.unwrap_or_default();
    let major = parse_major_version(&version);
    // Unknown version stays compatible so we never block a usable browser on metadata lookup failure.
    let compatible = major.is_none_or(|m| m >= MIN_CHROMIUM_MAJOR);
    json!({
        "engine": engine,
        "name": name,
        "version": version,
        "compatible": compatible,
        "reason": if compatible { Value::Null } else { json!("browser_outdated") }
    })
}

#[cfg(target_os = "macos")]
fn mac_app_version(app_path: &std::path::Path) -> Option<String> {
    let plist = app_path.join("Contents/Info.plist");
    let output = std::process::Command::new("/usr/bin/defaults")
        .args(["read"])
        .arg(&plist)
        .arg("CFBundleShortVersionString")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    let trimmed = text.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

#[cfg(windows)]
fn windows_exe_version(path: &std::path::Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };
    let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    // Query the executable's version resource without launching the browser or PowerShell.
    unsafe {
        let size = GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut());
        if size == 0 || size > 1024 * 1024 {
            return None;
        }
        let mut bytes = vec![0u8; size as usize];
        let data = bytes.as_mut_ptr().cast();
        if GetFileVersionInfoW(path.as_ptr(), 0, size, data) == 0 {
            return None;
        }
        let mut info = std::ptr::null_mut();
        let mut len = 0;
        if VerQueryValueW(data, [92u16, 0].as_ptr(), &mut info, &mut len) == 0
            || info.is_null()
            || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>()
        {
            return None;
        }
        let version = info.cast::<VS_FIXEDFILEINFO>().read_unaligned();
        let (high, low) = (version.dwProductVersionMS, version.dwProductVersionLS);
        (version.dwSignature == 0xfeef04bd && high >> 16 != 0).then(|| {
            format!(
                "{}.{}.{}.{}",
                high >> 16,
                high & 0xffff,
                low >> 16,
                low & 0xffff
            )
        })
    }
}

#[cfg(windows)]
fn browser_path(engine: Engine) -> Result<Option<std::path::PathBuf>, std::io::Error> {
    let executable = match engine {
        Engine::Chrome => r"Google\Chrome\Application\chrome.exe",
        Engine::Edge => r"Microsoft\Edge\Application\msedge.exe",
    };
    for root in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .into_iter()
        .filter_map(std::env::var_os)
    {
        let path = std::path::PathBuf::from(root).join(executable);
        if path.is_absolute() && path.try_exists()? && path.is_file() {
            return Ok(Some(path));
        }
    }
    Ok(None)
}

fn detect_installed_browsers() -> Option<Vec<Value>> {
    let mut found = Vec::new();
    for (engine, name) in [(Engine::Chrome, "Chrome"), (Engine::Edge, "Edge")] {
        #[cfg(target_os = "macos")]
        {
            let app = match engine {
                Engine::Chrome => "Google Chrome.app",
                Engine::Edge => "Microsoft Edge.app",
            };
            let roots = std::iter::once(std::path::PathBuf::from("/Applications")).chain(
                std::env::var_os("HOME")
                    .map(|home| std::path::PathBuf::from(home).join("Applications")),
            );
            for root in roots {
                let path = root.join(app);
                if path.try_exists().ok()? {
                    found.push(browser_version_entry(engine, name, mac_app_version(&path)));
                    break;
                }
            }
        }
        #[cfg(windows)]
        if let Some(path) = browser_path(engine).ok()? {
            found.push(browser_version_entry(
                engine,
                name,
                windows_exe_version(&path),
            ));
        }
    }
    Some(found)
}

#[tauri::command]
pub async fn task_browser_engines(window: WebviewWindow) -> Result<Value, String> {
    main(&window)?;
    let app = window.app_handle().clone();
    let expected = active_grant(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (status, daemon, rows) = match Bsk::installed(&app) {
            Ok(cli) => {
                #[cfg(windows)]
                let failed = cli.daemon().is_none() && cli.start_daemon().is_err();
                #[cfg(not(windows))]
                let failed = false;
                let daemon = cli.daemon();
                // Only a successful lookup can establish that no extension is connected.
                let rows = if daemon.as_ref().is_some_and(|service| service.compatible()) {
                    scan_profiles(&cli)
                } else {
                    Ok(Default::default())
                };
                let status = if failed && daemon.is_none() { "start_failed" }
                    else if rows.is_err() { "unavailable" } else { "ready" };
                (status, daemon, rows.unwrap_or_default())
            }
            Err("unavailable" | "browser_disconnected") => ("unavailable", None, Default::default()),
            Err(_) => ("missing", None, Default::default()),
        };
        let installed_browsers = detect_installed_browsers();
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
                .or_else(|| saved?.ids.get(engine.provider().id()).filter(|s| super::persistent_id(s)))?;
            Some(json!({"engine":engine, "id":id, "privateMode":active.is_some_and(|s| s.private)}))
        }).collect();
        let choice = selections.last();
        let mut response = json!({"selections":switches, "selected":choice.as_ref().map_or(json!("builtin"), |selected| json!(selected.profile.engine)),
            "browserId":choice.as_ref().map(|selected| &selected.profile.id),
            "privateMode":choice.as_ref().map(|selected| selected.private),"cliStatus":status,
            "daemonRunning":daemon.is_some(),"daemonVersion":daemon.as_ref().map(|service| &service.version),
            "daemonCompatible":daemon.as_ref().map(|service| service.compatible()),"profiles":rows.profiles,
            "incompatibleEngines":rows.incompatible, "unavailableEngines":rows.unavailable});
        if let Some(installed) = installed_browsers {
            response["installedBrowsers"] = json!(installed);
        }
        Ok(response)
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
        if open
            && detect_installed_browsers().is_some_and(|entries| {
                entries
                    .iter()
                    .any(|entry| entry["engine"] == json!(engine) && entry["compatible"] == false)
            })
        {
            return Err("browser_outdated".into());
        }
        if active_grant(&app)? != expected {
            return Err("permission_denied".into());
        }
        if open {
            open_extension_store(engine)?;
        }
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
fn browser_version_check_flags_outdated_edge_and_accepts_modern_or_unknown() {
    let old = browser_version_entry(Engine::Edge, "Edge", Some("85.0.564.67".into()));
    assert_eq!(old["compatible"], json!(false));
    assert_eq!(old["reason"], json!("browser_outdated"));

    assert_eq!(
        browser_version_entry(Engine::Chrome, "Chrome", Some("124.0".into()))["compatible"],
        false
    );
    assert_eq!(
        browser_version_entry(Engine::Chrome, "Chrome", Some("125.0".into()))["compatible"],
        true
    );
    let modern = browser_version_entry(Engine::Chrome, "Chrome", Some("132.0.6834.83".into()));
    assert_eq!(modern["compatible"], json!(true));
    assert!(modern["reason"].is_null());

    let unknown = browser_version_entry(Engine::Edge, "Edge", None);
    assert_eq!(unknown["compatible"], json!(true));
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
    assert_eq!(
        needs_store(&hung, Engine::Edge),
        Err("browser_disconnected")
    );
}

fn select_live_profile(
    profiles: Vec<super::Profile>,
    engine: Engine,
    browser_id: &str,
) -> Result<super::Profile, &'static str> {
    // Only match a fresh, validated scan. A UI choice may include a brand prefix
    // which is never interpreted as an upstream instance ID.
    profiles
        .into_iter()
        .find(|profile| profile.id == browser_id && profile.engine == engine)
        .ok_or("browser_disconnected")
}

#[test]
fn selected_brand_must_match_the_live_browser_and_channel() {
    let scan = super::parse_profiles(&[
        json!({"browser_name":"New Browser","instance_id":"abcd0123","extension_version":"0.7.1"}),
    ]);
    let profiles = scan.profiles;
    let id = profiles[0].id.clone();
    assert!(select_live_profile(profiles.clone(), Engine::Chrome, "abcd0123").is_err());
    assert!(select_live_profile(profiles.clone(), Engine::Chrome, "Brave:abcd0123").is_err());
    assert!(select_live_profile(profiles.clone(), Engine::Edge, &id).is_err());
    let chosen = select_live_profile(profiles, Engine::Chrome, &id).unwrap();
    assert_eq!(chosen.instance_id(), "abcd0123");
    assert_eq!(chosen.browser_name, "New Browser");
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
                .filter(|id| !id.is_empty())
                .ok_or("permission_denied")?;
            let profile =
                select_live_profile(profiles(&Bsk::installed(&app)?)?, engine, browser_id)?;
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
        let path = browser_path(engine)
            .ok()
            .flatten()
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
