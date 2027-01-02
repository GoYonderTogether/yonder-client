//! The Windows half of administrator execution: `ShellExecuteExW` with the `runas` verb on this
//! very GUI-subsystem executable (`--elevated-exec <job_dir>`).
//!
//! Launching `yonder-desktop.exe` instead of `cmd.exe` avoids allocating any console or Windows
//! Terminal window on Windows 10/11 while keeping UAC strictly OS-managed (`runas`). Inside the
//! elevated helper process, PowerShell is launched directly with `CREATE_NO_WINDOW` inside a Job
//! Object, writing `output.log`, `output.exit`, and `elevated.marker`, and polling `elevation.kill`
//! so the unprivileged client can cancel an elevated tree reliably.

use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};

#[cfg(windows)]
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED};
#[cfg(windows)]
use windows_sys::Win32::System::Threading::GetProcessId;
#[cfg(windows)]
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

pub const ELEVATED_EXEC_FLAG: &str = "--elevated-exec";
pub const ELEVATED_CONFIG_FILE: &str = "elevated.json";

/// Why an elevated command did not start. The caller maps these onto the terminal's error codes.
#[allow(dead_code)]
pub enum Failure {
    /// The owner declined the UAC prompt (`ERROR_CANCELLED`) → `elevation_denied`.
    Denied,
    /// No interactive session, files could not be written, or any other launch failure →
    /// `elevation_unavailable`.
    Unavailable,
}

/// Job-local manifest written by the unprivileged client and read by `--elevated-exec`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElevatedSpec {
    pub cwd: PathBuf,
    pub script: String,
    pub wrapper: String,
    pub log: String,
    pub exit: String,
    pub marker: String,
}

fn plain_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0'])
        && Path::new(name)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

fn file_name_of(path: &Path) -> std::io::Result<String> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "missing file name"))?;
    if !plain_filename(name) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "invalid file name",
        ));
    }
    Ok(name.to_owned())
}

impl ElevatedSpec {
    pub fn validate(&self) -> Result<(), &'static str> {
        if !self.cwd.is_absolute() || !self.cwd.is_dir() {
            return Err("invalid_cwd");
        }
        for name in [
            self.script.as_str(),
            self.wrapper.as_str(),
            self.log.as_str(),
            self.exit.as_str(),
            self.marker.as_str(),
        ] {
            if !plain_filename(name) {
                return Err("invalid_spec_path");
            }
        }
        Ok(())
    }
}

/// Write `command.ps1`, `wrapper.ps1` (both UTF-8 BOM), and `elevated.json` into the job dir.
#[allow(dead_code)]
pub fn write_bundle(
    job_dir: &Path,
    command: &str,
    log: &Path,
    exit: &Path,
    cwd: &Path,
) -> std::io::Result<PathBuf> {
    let script = job_dir.join("command.ps1");
    crate::windows_process::write_ps1_with_bom(&script, command)?;
    let wrapper = job_dir.join("wrapper.ps1");
    crate::windows_process::write_ps1_with_bom(
        &wrapper,
        crate::windows_process::WINDOWS_WRAPPER_SCRIPT,
    )?;
    let marker = job_dir.join("elevated.marker");
    let spec = ElevatedSpec {
        cwd: cwd.to_path_buf(),
        script: file_name_of(&script)?,
        wrapper: file_name_of(&wrapper)?,
        log: file_name_of(log)?,
        exit: file_name_of(exit)?,
        marker: file_name_of(&marker)?,
    };
    let config_path = job_dir.join(ELEVATED_CONFIG_FILE);
    let json = serde_json::to_vec(&spec)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(&config_path, json)?;
    Ok(config_path)
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Start `current_exe() --elevated-exec "<job_dir>"` with the `runas` verb and return its pid.
/// `ShellExecuteExW` blocks until UAC is answered and returns 0 with `ERROR_CANCELLED` if denied.
#[cfg(windows)]
pub fn start(
    job_dir: &Path,
    command: &str,
    log: &Path,
    exit: &Path,
    cwd: &Path,
) -> Result<u32, Failure> {
    write_bundle(job_dir, command, log, exit, cwd).map_err(|_| Failure::Unavailable)?;
    let exe = std::env::current_exe().map_err(|_| Failure::Unavailable)?;
    let verb = wide("runas");
    let file = wide(&exe.to_string_lossy());
    let parameters = wide(&format!("{ELEVATED_EXEC_FLAG} \"{}\"", job_dir.display()));

    unsafe {
        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = parameters.as_ptr();
        info.nShow = SW_HIDE;

        if ShellExecuteExW(&mut info) == 0 {
            return Err(if GetLastError() == ERROR_CANCELLED {
                Failure::Denied
            } else {
                Failure::Unavailable
            });
        }

        if info.hProcess.is_null() {
            return Err(Failure::Unavailable);
        }
        let pid = GetProcessId(info.hProcess);
        CloseHandle(info.hProcess);
        if pid == 0 {
            return Err(Failure::Unavailable);
        }
        Ok(pid)
    }
}

/// Entrypoint for `--elevated-exec <job_dir>` in `main.rs`. Returns `Some(exit_code)` when this
/// invocation is the elevated helper, or `None` for normal app startup.
#[cfg(windows)]
pub fn dispatch(args: impl Iterator<Item = OsString>) -> Option<i32> {
    let args: Vec<OsString> = args.collect();
    if args.len() != 2 || args[0] != ELEVATED_EXEC_FLAG {
        return None;
    }
    Some(run_elevated_job(Path::new(&args[1])))
}

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn dispatch(_args: impl Iterator<Item = OsString>) -> Option<i32> {
    None
}

#[cfg(windows)]
fn run_elevated_job(job_dir: &Path) -> i32 {
    use std::process::{Command, Stdio};
    use std::time::Duration;

    let Ok(raw) = std::fs::read(job_dir.join(ELEVATED_CONFIG_FILE)) else {
        return 1;
    };
    let Ok(spec) = serde_json::from_slice::<ElevatedSpec>(&raw) else {
        return 1;
    };
    if spec.validate().is_err() {
        return 1;
    }
    let marker = job_dir.join(&spec.marker);
    let script = job_dir.join(&spec.script);
    let wrapper = job_dir.join(&spec.wrapper);
    let log = job_dir.join(&spec.log);
    let exit_path = job_dir.join(&spec.exit);
    let kill_marker = job_dir.join("elevation.kill");

    let _ = std::fs::write(&marker, b"elevated");

    let Ok(output) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log)
    else {
        let _ = std::fs::write(&exit_path, b"1");
        return 0;
    };
    let Ok(errors) = output.try_clone() else {
        let _ = std::fs::write(&exit_path, b"1");
        return 0;
    };

    let ps = crate::windows_process::resolve_powershell();
    let mut command = Command::new(ps);
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&wrapper)
        .arg(&script)
        .arg(&exit_path)
        .current_dir(&spec.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::from(output))
        .stderr(Stdio::from(errors));
    crate::env_paths::apply(&mut command);

    let mut child = match crate::windows_process::spawn_hidden_in_job(&mut command) {
        Ok(child) => child,
        Err(_) => {
            let _ = std::fs::write(&exit_path, b"1");
            return 0;
        }
    };

    let status = loop {
        if kill_marker.exists() {
            let _ = crate::shell_process_windows::terminate(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return 0;
        }
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(_) => break None,
        }
    };

    if !exit_path.exists() {
        let code = status.and_then(|s| s.code()).unwrap_or(1);
        let _ = std::fs::write(&exit_path, code.to_string());
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_bundle_and_validate_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().join("work");
        std::fs::create_dir(&cwd).unwrap();
        let log = dir.path().join("output.log");
        let exit = dir.path().join("output.exit");

        let config = write_bundle(dir.path(), "Write-Output 'ok'", &log, &exit, &cwd).unwrap();
        assert!(config.is_file());
        assert!(dir.path().join("command.ps1").is_file());
        assert!(dir.path().join("wrapper.ps1").is_file());

        let raw = std::fs::read(&config).unwrap();
        let spec: ElevatedSpec = serde_json::from_slice(&raw).unwrap();
        assert_eq!(spec.validate(), Ok(()));
        assert_eq!(spec.script, "command.ps1");
        assert_eq!(spec.wrapper, "wrapper.ps1");
        assert_eq!(spec.log, "output.log");
        assert_eq!(spec.exit, "output.exit");
        assert_eq!(spec.marker, "elevated.marker");
    }

    #[test]
    fn validate_rejects_traversal_and_non_absolute_cwd() {
        let dir = tempfile::tempdir().unwrap();
        let base = ElevatedSpec {
            cwd: dir.path().to_path_buf(),
            script: "command.ps1".into(),
            wrapper: "wrapper.ps1".into(),
            log: "output.log".into(),
            exit: "output.exit".into(),
            marker: "elevated.marker".into(),
        };
        assert_eq!(base.validate(), Ok(()));

        for bad in ["../escape.ps1", r"sub\command.ps1", "C:evil.ps1", "", ".hidden"] {
            let mut spec = base.clone();
            spec.script = bad.into();
            assert_eq!(spec.validate(), Err("invalid_spec_path"), "{bad:?}");
        }

        let mut rel_cwd = base;
        rel_cwd.cwd = PathBuf::from("relative/path");
        assert_eq!(rel_cwd.validate(), Err("invalid_cwd"));
    }
}
