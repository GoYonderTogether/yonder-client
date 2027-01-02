//! Version-pinned BrowserSkill CLI for the scoped task-browser sessions.

use serde_json::Value;
use std::io::Read;
use std::path::PathBuf;
#[cfg(windows)]
use std::process::Child;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri::Manager;

const MIN_MAJOR: u64 = 0;
const MIN_MINOR: u64 = 5;
const MIN_PATCH: u64 = 0;
const LIMIT: usize = 1024 * 1024;

/// Accepts `bsk` versions `>= 0.5.0` within the `0.x` series (e.g. `0.5.0`, `0.7.1`, `bsk 0.7.1`).
pub fn compatible_version(raw: &str) -> bool {
    let trimmed = raw.trim();
    let version = trimmed.strip_prefix("bsk ").unwrap_or(trimmed);
    let core = version.split(['-', '+']).next().unwrap_or(version);
    let mut parts = core.split('.');
    let (Some(maj), Some(min), Some(pat), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    let (Ok(maj), Ok(min), Ok(pat)) = (maj.parse::<u64>(), min.parse::<u64>(), pat.parse::<u64>())
    else {
        return false;
    };
    maj == MIN_MAJOR && (min > MIN_MINOR || (min == MIN_MINOR && pat >= MIN_PATCH))
}

pub struct Bsk {
    program: PathBuf,
    home: PathBuf,
}

#[derive(Clone, PartialEq, Eq, serde::Deserialize)]
pub struct Daemon {
    pid: u32,
    started_at_epoch_secs: u64,
    pub version: String,
}

impl Daemon {
    pub fn compatible(&self) -> bool {
        compatible_version(&self.version)
    }
}

#[cfg(windows)]
static MANAGED_DAEMON: Mutex<Option<Child>> = Mutex::new(None);

#[cfg(windows)]
pub fn stop_managed_daemon() {
    if let Ok(mut slot) = MANAGED_DAEMON.lock() {
        if let Some(mut child) = slot.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Bsk {
    #[cfg(target_os = "macos")]
    pub fn installed(app: &AppHandle) -> Result<Self, &'static str> {
        let expected = crate::browser_skill::active_grant(app).map_err(|_| "permission_denied")?;
        let host = app.state::<crate::browser_host::BrowserHost>();
        if host.endpoint().is_none() {
            if !app
                .path()
                .resource_dir()
                .map_err(|_| "browser_not_installed")?
                .join("browser/bsk")
                .is_file()
            {
                return Err("browser_not_installed");
            }
            crate::local_files::sync_browser_host(app);
        }
        let until = Instant::now() + Duration::from_secs(4);
        loop {
            if crate::browser_skill::active_grant(app).ok().as_ref() != Some(&expected) {
                return Err("permission_denied");
            }
            if let Some((program, home)) = host.endpoint() {
                let cli = Self { program, home };
                if cli.daemon().is_some() {
                    return Ok(cli);
                }
            }
            if Instant::now() >= until {
                return Err("browser_disconnected");
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub fn installed(app: &AppHandle) -> Result<Self, &'static str> {
        let home = app.path().home_dir().map_err(|_| "browser_not_installed")?;
        let program = app
            .path()
            .resource_dir()
            .map_err(|_| "browser_not_installed")?
            .join("browser-skill")
            .join("bsk.exe");
        if !program.is_file() {
            return Err("browser_not_installed");
        }
        Ok(Self {
            program,
            home: home.join(".bsk"),
        })
    }

    pub fn start_daemon(&self) -> Result<(), &'static str> {
        if let Some(service) = self.daemon() {
            return if service.compatible() {
                Ok(())
            } else {
                Err("unavailable")
            };
        }
        #[cfg(target_os = "macos")]
        return Err("browser_disconnected");
        #[cfg(windows)]
        {
            let mut slot = MANAGED_DAEMON.lock().map_err(|_| "browser_start_failed")?;
            if self.daemon().is_some() {
                return self.ready_daemon().map(|_| ());
            }
            // Never lose ownership of a still-running child if its state file disappears.
            if let Some(child) = slot.as_mut() {
                if !matches!(child.try_wait(), Ok(Some(_))) {
                    return Err("browser_start_failed");
                }
                slot.take();
            }
            std::fs::create_dir_all(&self.home).map_err(|_| "browser_start_failed")?;
            let mut child = self
                .foreground()
                .spawn()
                .map_err(|_| "browser_start_failed")?;
            let deadline = Instant::now() + Duration::from_secs(6);
            while Instant::now() < deadline {
                if !matches!(child.try_wait(), Ok(None)) {
                    break;
                }
                if let Some(service) = self.daemon() {
                    if service.pid == child.id() && service.compatible() {
                        *slot = Some(child);
                        return Ok(());
                    }
                    break;
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            let _ = child.kill();
            let _ = child.wait();
            Err("browser_start_failed")
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        self.run(
            &["daemon", "start", "--mode", "local"],
            Duration::from_secs(15),
            None,
        )
        .map(|_| ())
    }

    pub fn daemon(&self) -> Option<Daemon> {
        let mut file = std::fs::File::open(self.home.join("daemon.json"))
            .ok()?
            .take(4096);
        let service: Daemon = serde_json::from_reader(&mut file).ok()?;
        (service.pid > 0 && alive(service.pid)).then_some(service)
    }

    pub fn ready_daemon(&self) -> Result<Daemon, &'static str> {
        let service = self.daemon().ok_or("browser_disconnected")?;
        if service.compatible() {
            Ok(service)
        } else {
            Err("unavailable")
        }
    }

    pub fn json(
        &self,
        argv: &[&str],
        timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> Result<Value, &'static str> {
        self.ready_daemon()?;
        let args = std::iter::once("--json")
            .chain(argv.iter().copied())
            .collect::<Vec<_>>();
        let stdout = self.run(&args, timeout, cancel)?;
        serde_json::from_str(&stdout).map_err(|_| "operation_failed")
    }

    fn command(&self) -> Command {
        let mut command = Command::new(&self.program);
        for (key, _) in std::env::vars_os() {
            if key
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("BSK_")
            {
                command.env_remove(key);
            }
        }
        command
            .env("BSK_HOME", &self.home)
            .env("BSK_AUTO_START", "0")
            .env("BSK_AUTO_UPDATE", "off")
            .env("BSK_BROWSER_WAIT_MS", "0")
            .env("BSK_UPDATE_MANIFEST_URL", "http://127.0.0.1:1/disabled");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        command
    }

    #[cfg(any(windows, test))]
    fn foreground(&self) -> Command {
        let mut command = self.command();
        command
            .args(["daemon", "start", "--foreground", "--port", "52800"])
            .env("BSK_DAEMON_IDLE", "never")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
    }

    fn run(
        &self,
        args: &[&str],
        timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> Result<String, &'static str> {
        if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
            return Err("cancelled");
        }
        let mut command = self.command();
        command
            .args(args)
            .env("BSK_CANCEL_ON_STDIN_CLOSE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        crate::windows_process::hide_console(&mut command);
        let mut child = command.spawn().map_err(|_| "browser_not_installed")?;
        let input = child.stdin.take();
        let stdout = child.stdout.take().ok_or("operation_failed")?;
        let stderr = child.stderr.take().ok_or("operation_failed")?;
        let out = std::thread::spawn(move || drain(stdout));
        let err = std::thread::spawn(move || drain(stderr));
        let deadline = Instant::now() + timeout;
        let result = loop {
            if let Some(status) = child.try_wait().map_err(|_| "operation_failed")? {
                break Ok(status);
            }
            if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
                break Err("cancelled");
            }
            if Instant::now() >= deadline {
                break Err("operation_failed");
            }
            std::thread::sleep(Duration::from_millis(30));
        };
        drop(input);
        let status = match result {
            Ok(status) => status,
            Err(error) => {
                // The upstream CLI closes its mutation request when stdin closes. If it does not
                // finish promptly, terminate only our CLI child, never the daemon or the browser.
                for _ in 0..10 {
                    if child.try_wait().ok().flatten().is_some() {
                        return Err(error);
                    }
                    std::thread::sleep(Duration::from_millis(30));
                }
                let _ = child.kill();
                let _ = child.wait();
                return Err(error);
            }
        };
        let stdout = out.join().map_err(|_| "operation_failed")??;
        let stderr = err.join().map_err(|_| "operation_failed")??;
        if status.success() {
            return Ok(stdout);
        }
        let value = serde_json::from_str::<Value>(&stderr)
            .or_else(|_| serde_json::from_str(&stdout))
            .unwrap_or(Value::Null);
        let code = value["code"]
            .as_str()
            .or_else(|| value["error"]["code"].as_str());
        Err(cli_error(code, status.code()))
    }
}

fn cli_error(code: Option<&str>, status: Option<i32>) -> &'static str {
    match code {
        Some("invalid_arguments" | "invalid_argument" | "invalid_request") => "invalid_arguments",
        Some("no_browser_connected" | "browser_disconnected" | "daemon_unavailable") => {
            "browser_disconnected"
        }
        Some("not_found" | "session_not_found" | "user_interrupted") => "browser_session_not_found",
        Some("permission_denied") => "permission_denied",
        Some("cancelled") => "cancelled",
        None if status == Some(2) => "browser_disconnected",
        _ => "operation_failed",
    }
}

#[cfg(target_os = "macos")]
fn alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return false;
    };
    // Signal zero is a lookup only. Never signal or replace another daemon.
    let running = unsafe { libc::kill(pid, 0) == 0 };
    running || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(windows)]
fn alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return false;
        }
        let mut code = 0;
        let alive = GetExitCodeProcess(process, &mut code) != 0 && code == STILL_ACTIVE as u32;
        CloseHandle(process);
        alive
    }
}

fn drain(mut pipe: impl Read) -> Result<String, &'static str> {
    let mut bounded = pipe.by_ref().take((LIMIT + 1) as u64);
    let mut bytes = Vec::new();
    bounded
        .read_to_end(&mut bytes)
        .map_err(|_| "operation_failed")?;
    std::io::copy(&mut pipe, &mut std::io::sink()).map_err(|_| "operation_failed")?;
    if bytes.len() > LIMIT {
        return Err("operation_failed");
    }
    String::from_utf8(bytes).map_err(|_| "operation_failed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structured_errors_take_priority_over_exit_status() {
        assert_eq!(
            cli_error(Some("invalid_arguments"), Some(2)),
            "invalid_arguments"
        );
        assert_eq!(
            cli_error(Some("no_browser_connected"), Some(1)),
            "browser_disconnected"
        );
        assert_eq!(cli_error(Some("other"), Some(2)), "operation_failed");
        assert_eq!(cli_error(None, Some(2)), "browser_disconnected");
    }

    #[test]
    fn foreground_service_does_not_detach_or_inherit_cli_cancellation() {
        let cli = Bsk {
            program: "bsk.exe".into(),
            home: "test-home".into(),
        };
        let command = cli.foreground();
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            ["daemon", "start", "--foreground", "--port", "52800"]
        );
        let env: std::collections::HashMap<_, _> = command.get_envs().collect();
        assert_eq!(
            env[std::ffi::OsStr::new("BSK_HOME")],
            Some(cli.home.as_os_str())
        );
        assert_eq!(
            env[std::ffi::OsStr::new("BSK_AUTO_START")],
            Some(std::ffi::OsStr::new("0"))
        );
        assert!(env
            .get(std::ffi::OsStr::new("BSK_CANCEL_ON_STDIN_CLOSE"))
            .copied()
            .flatten()
            .is_none());
    }

    #[test]
    fn incompatible_running_daemon_blocks_start_and_commands() {
        let home = std::env::temp_dir().join(format!("yonder-bsk-test-{}", std::process::id()));
        std::fs::create_dir(&home).unwrap();
        std::fs::write(
            home.join("daemon.json"),
            serde_json::json!({
                "pid": std::process::id(), "started_at_epoch_secs": 1, "version": "0.3.3",
            })
            .to_string(),
        )
        .unwrap();
        let cli = Bsk {
            program: home.join("unused"),
            home,
        };
        assert_eq!(cli.start_daemon(), Err("unavailable"));
        assert_eq!(
            cli.json(&["browsers"], Duration::from_secs(1), None),
            Err("unavailable")
        );
        std::fs::remove_dir_all(&cli.home).unwrap();
    }

    #[test]
    fn compatible_version_accepts_minor_upgrades_within_0x() {
        assert!(compatible_version("0.5.0"));
        assert!(compatible_version("0.7.1"));
        assert!(compatible_version("bsk 0.7.1"));
        assert!(compatible_version("0.7.1-rc.1"));
        assert!(!compatible_version("0.4.9"));
        assert!(!compatible_version("0.3.3"));
        assert!(!compatible_version("1.0.0"));
        assert!(!compatible_version("invalid"));
    }
}
