use tauri::{plugin::TauriPlugin, AppHandle, Runtime};

#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
struct AndroidDeviceInfo<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[tauri::command]
async fn system_name<R: Runtime>(_app: AppHandle<R>) -> Option<String> {
    #[cfg(target_os = "android")]
    return _app
        .state::<AndroidDeviceInfo<R>>()
        .0
        .run_mobile_plugin_async("systemName", ())
        .await
        .ok();

    #[cfg(target_os = "ios")]
    {
        let (send, mut receive) = tauri::async_runtime::channel(1);
        _app.run_on_main_thread(move || {
            let _ = send.try_send(apple_name());
        })
        .ok()?;
        receive.recv().await.flatten()
    }

    #[cfg(target_os = "macos")]
    return apple_name();
    #[cfg(target_os = "windows")]
    return windows_name();
    #[cfg(target_os = "linux")]
    return std::fs::read_to_string("/proc/sys/kernel/hostname").ok();
    #[cfg(not(any(
        target_os = "android",
        target_os = "ios",
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    )))]
    None
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn apple_name() -> Option<String> {
    use std::ffi::{c_char, c_void, CStr};

    extern "C" {
        fn yonder_apple_device_name(
            context: *mut c_void,
            reply: extern "C" fn(*mut c_void, *const c_char),
        );
    }

    extern "C" fn copy_name(context: *mut c_void, name: *const c_char) {
        if !name.is_null() {
            // The bridge calls this synchronously while the NSString and the output slot live.
            unsafe {
                *context.cast::<Option<String>>() =
                    CStr::from_ptr(name).to_str().ok().map(str::to_owned);
            }
        }
    }

    let mut name: Option<String> = None;
    unsafe { yonder_apple_device_name((&mut name as *mut Option<String>).cast(), copy_name) };
    name
}

#[cfg(target_os = "windows")]
fn windows_name() -> Option<String> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetComputerNameExW(format: i32, name: *mut u16, size: *mut u32) -> i32;
    }
    const COMPUTER_NAME_PHYSICAL_DNS_HOSTNAME: i32 = 5;
    let mut name = [0; 256];
    let mut size = name.len() as u32;
    // The buffer can hold the maximum DNS name with its terminating zero.
    let ok = unsafe {
        GetComputerNameExW(
            COMPUTER_NAME_PHYSICAL_DNS_HOSTNAME,
            name.as_mut_ptr(),
            &mut size,
        )
    } != 0;
    ok.then(|| String::from_utf16_lossy(&name[..size as usize]))
}

#[cfg(not(target_os = "android"))]
const INSTALLATION_ID_FILE: &str = "installation-id";

fn is_valid_installation_id(id: &str) -> bool {
    let len = id.len();
    (16..=128).contains(&len)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn validated_installation_id(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    is_valid_installation_id(trimmed).then(|| trimmed.to_owned())
}

#[cfg(not(target_os = "android"))]
fn generate_uuid_v4() -> Option<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).ok()?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Some(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15],
    ))
}

#[cfg(not(target_os = "android"))]
fn write_installation_id_atomic(path: &std::path::Path, id: &str) -> Option<()> {
    use std::io::Write;
    let parent = path.parent()?;
    std::fs::create_dir_all(parent).ok()?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).ok()?;
    temp.write_all(id.as_bytes()).ok()?;
    temp.flush().ok()?;
    temp.persist(path).ok()?;
    Some(())
}

/// Resolve the stable native installation ID at `path`, migrating a valid `legacy_id` before
/// generating a fresh UUID v4 so existing installations keep their server device identity.
#[cfg(not(target_os = "android"))]
fn resolve_installation_id_at(path: &std::path::Path, legacy_id: Option<&str>) -> Option<String> {
    // Development StrictMode may run shell boot twice; both calls must return the same ID.
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _lock = LOCK.lock().ok()?;
    if let Ok(existing) = std::fs::read_to_string(path) {
        if let Some(valid) = validated_installation_id(Some(&existing)) {
            return Some(valid);
        }
    }
    let id = validated_installation_id(legacy_id).or_else(generate_uuid_v4)?;
    write_installation_id_atomic(path, &id)?;
    Some(id)
}

/// The device's stable installation identity: a file in the app's own data directory, not WebView
/// storage. The legacy id the WebView still holds is migrated into that file on first call, so
/// existing desktop and iOS installations keep their row across WebView storage resets.
#[tauri::command]
async fn installation_id<R: Runtime>(_app: AppHandle<R>, legacy_id: Option<String>) -> Option<String> {
    #[cfg(not(target_os = "android"))]
    {
        #[cfg(desktop)]
        let root = crate::env_paths::app_local_data_root()?;
        #[cfg(target_os = "ios")]
        let root = {
            use tauri::Manager;
            _app.path().app_local_data_dir().ok()?
        };
        return resolve_installation_id_at(&root.join(INSTALLATION_ID_FILE), legacy_id.as_deref());
    }
    #[cfg(target_os = "android")]
    {
        validated_installation_id(legacy_id.as_deref())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = tauri::plugin::Builder::new("yonder-device-info")
        .invoke_handler(tauri::generate_handler![system_name, installation_id]);
    #[cfg(target_os = "android")]
    let builder = builder.setup(|app, api| {
        app.manage(AndroidDeviceInfo(api.register_android_plugin(
            "net.yonderbot.app",
            "YonderDeviceInfoPlugin",
        )?));
        Ok(())
    });
    builder.build()
}

#[cfg(all(desktop, test))]
mod tests {
    use super::*;

    #[test]
    fn creates_installation_id_once_and_stays_stable() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("installation-id");

        let first = resolve_installation_id_at(&path, None).expect("generates id");
        assert!(is_valid_installation_id(&first));
        assert_eq!(first.len(), 36);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), first);

        let second = resolve_installation_id_at(&path, Some("legacy_valid_id_123456"))
            .expect("returns existing id");
        assert_eq!(second, first);
    }

    #[test]
    fn simultaneous_shell_boots_share_one_installation_id() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("installation-id");
        let start = std::sync::Barrier::new(2);
        std::thread::scope(|threads| {
            let resolve = || {
                start.wait();
                resolve_installation_id_at(&path, None).unwrap()
            };
            let a = threads.spawn(resolve);
            let b = threads.spawn(resolve);
            assert_eq!(a.join().unwrap(), b.join().unwrap());
        });
    }

    #[test]
    fn migrates_valid_legacy_id_when_file_missing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("installation-id");
        let legacy = "550e8400-e29b-41d4-a716-446655440000";

        let resolved = resolve_installation_id_at(&path, Some(&format!("  {legacy} \n")))
            .expect("migrates legacy id");
        assert_eq!(resolved, legacy);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), legacy);
    }

    #[test]
    fn ignores_invalid_legacy_id_and_overwrites_corrupt_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("installation-id");
        std::fs::write(&path, "bad!id").unwrap();

        let resolved =
            resolve_installation_id_at(&path, Some("too-short")).expect("replaces invalid ids");
        assert_ne!(resolved, "too-short");
        assert_ne!(resolved, "bad!id");
        assert!(is_valid_installation_id(&resolved));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), resolved);

        let too_long = "a".repeat(129);
        let dir2 = tempfile::tempdir().unwrap();
        let path2 = dir2.path().join("installation-id");
        let resolved2 = resolve_installation_id_at(&path2, Some(&too_long)).unwrap();
        assert_ne!(resolved2, too_long);
        assert!(is_valid_installation_id(&resolved2));
    }
}
