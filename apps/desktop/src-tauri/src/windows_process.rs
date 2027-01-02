//! Unified Windows process launch, PowerShell resolution, UTF-8 wrapper, and custom connector
//! environment/entry routing helpers.
//!
//! Centralizing `CREATE_NO_WINDOW`, `CREATE_NEW_PROCESS_GROUP`, and `CREATE_SUSPENDED` here keeps
//! desktop background spawns free of flashing console / Windows Terminal windows and eliminates the
//! spawn-to-job-object race.

use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

#[allow(dead_code)]
pub const CREATE_SUSPENDED: u32 = 0x0000_0004;
#[allow(dead_code)]
pub const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
#[allow(dead_code)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Hide any console window on Windows. No-op on other platforms.
pub fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Start the process in its own process group with no console window on Windows.
#[allow(dead_code)]
pub fn hide_console_group(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Spawn a headless child and, on Windows, bind it to a Job Object while its primary thread is
/// still suspended (`CREATE_SUSPENDED`) so grandchildren spawned immediately cannot escape tree
/// termination.
pub fn spawn_hidden_in_job(command: &mut Command) -> io::Result<Child> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_SUSPENDED);
        let mut child = command.spawn()?;
        // Best-effort job assignment before resuming: if assignment fails (e.g. restricted host
        // job policy), keep running and rely on `taskkill /T` fallback.
        let _ = crate::shell_process_windows::assign(child.id());
        if let Err(err) = crate::shell_process_windows::resume_process_threads(child.id()) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(err);
        }
        return Ok(child);
    }
    #[cfg(not(windows))]
    {
        command.spawn()
    }
}

/// Write UTF-8 script text with a BOM so both Windows PowerShell 5.1 and PowerShell 7 decode it
/// as UTF-8 regardless of system ANSI code page (e.g. CP936).
pub fn write_ps1_with_bom(path: &Path, content: &str) -> io::Result<()> {
    let mut bytes = Vec::with_capacity(3 + content.len());
    bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    bytes.extend_from_slice(content.as_bytes());
    std::fs::write(path, bytes)
}

/// PowerShell wrapper run directly with `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File`.
///
/// Enforces UTF-8 console/pipeline encoding, executes the command script verbatim via `&`,
/// preserves `$LASTEXITCODE` / `$?`, prints terminating errors to stderr, and writes the final
/// exit code to the `.exit` file in `finally` before exiting with that same code.
pub const WINDOWS_WRAPPER_SCRIPT: &str = r#"param(
    [Parameter(Mandatory = $true)][string]$__yonder_script,
    [Parameter(Mandatory = $true)][string]$__yonder_exit
)
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
try { [Console]::InputEncoding = $utf8NoBom } catch {}
try { [Console]::OutputEncoding = $utf8NoBom } catch {}
try { $OutputEncoding = $utf8NoBom } catch {}
$ErrorActionPreference = 'Continue'
$global:LASTEXITCODE = 0
$__yonder_code = 0
$__yonder_err_before = $Error.Count
try {
    & $__yonder_script
    $__yonder_ok = $?
    if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        $__yonder_code = [int]$LASTEXITCODE
    } elseif (-not $__yonder_ok -or $Error.Count -gt $__yonder_err_before) {
        $__yonder_code = 1
    } else {
        $__yonder_code = 0
    }
} catch {
    try {
        [Console]::Error.WriteLine(($_ | Out-String))
    } catch {
        [Console]::Error.WriteLine("$($_.Exception.Message)")
    }
    if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        $__yonder_code = [int]$LASTEXITCODE
    } else {
        $__yonder_code = 1
    }
} finally {
    try {
        [System.IO.File]::WriteAllText($__yonder_exit, "$__yonder_code", $utf8NoBom)
    } catch {}
}
exit $__yonder_code
"#;

/// Resolve `pwsh.exe` (PowerShell 7+) first, falling back to Windows PowerShell 5.1.
#[allow(dead_code)]
pub fn resolve_powershell_in(
    path_env: Option<&OsStr>,
    program_files: &[PathBuf],
    system_root: Option<&Path>,
) -> PathBuf {
    if let Some(raw_path) = path_env {
        // Use semicolon splitting explicitly so unit tests run identically on POSIX and Windows.
        for entry in raw_path.to_string_lossy().split(';') {
            let trimmed = entry.trim().trim_matches('"');
            if trimmed.is_empty() {
                continue;
            }
            let candidate = Path::new(trimmed).join("pwsh.exe");
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    for root in program_files {
        let candidate = root.join("PowerShell").join("7").join("pwsh.exe");
        if candidate.is_file() {
            return candidate;
        }
    }
    if let Some(root) = system_root {
        let candidate = root
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");
        if candidate.is_file() {
            return candidate;
        }
    }
    PathBuf::from("powershell.exe")
}

/// Resolve the best PowerShell executable on the current Windows machine.
pub fn resolve_powershell() -> PathBuf {
    let path_env = std::env::var_os("PATH");
    let program_files: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(std::env::var_os)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .collect();
    let system_root = std::env::var_os("SystemRoot")
        .or_else(|| std::env::var_os("WINDIR"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    resolve_powershell_in(path_env.as_deref(), &program_files, system_root.as_deref())
}

const WINDOWS_CONNECTOR_ENV_ALLOWLIST: &[&str] = &[
    "PATH",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMDATA",
    "SYSTEMDRIVE",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
];

/// Build the minimal safe environment for a Windows custom connector subprocess.
/// Retains OS essentials required by Winsock/SSL/PowerShell/Python while withholding user secrets
/// such as API tokens or proxies.
#[allow(dead_code)]
pub fn custom_connector_env_windows(
    lookup: impl Fn(&str) -> Option<String>,
    runtime_bin: Option<&Path>,
) -> Vec<(String, String)> {
    let mut env = Vec::new();
    let mut path_value: Option<String> = None;
    let mut system_root: Option<String> = None;

    for &name in WINDOWS_CONNECTOR_ENV_ALLOWLIST {
        if let Some(value) = lookup(name).filter(|v| !v.is_empty()) {
            if name == "PATH" {
                path_value = Some(value);
                continue;
            }
            if name == "SYSTEMROOT" {
                system_root = Some(value.clone());
            }
            env.push((name.to_string(), value));
        }
    }

    let mut path_parts: Vec<String> = Vec::new();
    if let Some(bin) = runtime_bin {
        path_parts.push(bin.to_string_lossy().into_owned());
    }
    if let Some(existing) = path_value {
        path_parts.push(existing);
    } else if let Some(root) = system_root.as_deref() {
        path_parts.push(format!(r"{root}\System32"));
        path_parts.push(root.to_string());
    }
    if !path_parts.is_empty() {
        env.push(("PATH".into(), path_parts.join(";")));
    }

    env.push(("PYTHONUTF8".into(), "1".into()));
    env.push(("PYTHONIOENCODING".into(), "utf-8".into()));
    env.push(("PYTHONNOUSERSITE".into(), "1".into()));
    env.push(("LANG".into(), "C.UTF-8".into()));
    env
}

/// Route a Windows custom connector entry file directly to its interpreter or executable without
/// going through `cmd.exe`.
#[allow(dead_code)]
pub fn resolve_connector_entry_windows(
    entry: &Path,
    runtime_python: Option<&Path>,
    runtime_node: Option<&Path>,
    powershell: &Path,
) -> (PathBuf, Vec<OsString>) {
    let ext = entry
        .extension()
        .and_then(OsStr::to_str)
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("py") => (
            runtime_python
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("python.exe")),
            vec![entry.as_os_str().to_os_string()],
        ),
        Some("mjs" | "cjs" | "js") => (
            runtime_node
                .map(Path::to_path_buf)
                .unwrap_or_else(|| PathBuf::from("node.exe")),
            vec![entry.as_os_str().to_os_string()],
        ),
        Some("ps1") => (
            powershell.to_path_buf(),
            vec![
                OsString::from("-NoProfile"),
                OsString::from("-NonInteractive"),
                OsString::from("-ExecutionPolicy"),
                OsString::from("Bypass"),
                OsString::from("-File"),
                entry.as_os_str().to_os_string(),
            ],
        ),
        _ => (entry.to_path_buf(), Vec::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::fs;

    #[test]
    fn resolve_powershell_prefers_pwsh_then_windows_powershell() {
        let dir = tempfile::tempdir().unwrap();
        let path_pwsh_dir = dir.path().join("path-pwsh");
        let pf_dir = dir.path().join("pf");
        let pf_pwsh = pf_dir.join("PowerShell").join("7").join("pwsh.exe");
        let sys_dir = dir.path().join("Windows");
        let win_ps = sys_dir
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");

        // Fallback when nothing exists.
        assert_eq!(
            resolve_powershell_in(None, &[pf_dir.clone()], Some(&sys_dir)),
            PathBuf::from("powershell.exe")
        );

        // Falls back to SystemRoot WindowsPowerShell 5.1.
        fs::create_dir_all(win_ps.parent().unwrap()).unwrap();
        fs::write(&win_ps, b"").unwrap();
        assert_eq!(
            resolve_powershell_in(None, &[pf_dir.clone()], Some(&sys_dir)),
            win_ps
        );

        // Prefers ProgramFiles PowerShell 7 over WindowsPowerShell 5.1.
        fs::create_dir_all(pf_pwsh.parent().unwrap()).unwrap();
        fs::write(&pf_pwsh, b"").unwrap();
        assert_eq!(
            resolve_powershell_in(None, &[pf_dir.clone()], Some(&sys_dir)),
            pf_pwsh
        );

        // Prefers PATH pwsh.exe over ProgramFiles.
        fs::create_dir_all(&path_pwsh_dir).unwrap();
        let path_pwsh = path_pwsh_dir.join("pwsh.exe");
        fs::write(&path_pwsh, b"").unwrap();
        let path_env = OsString::from(format!(r"C:\missing;{}", path_pwsh_dir.display()));
        assert_eq!(
            resolve_powershell_in(Some(&path_env), &[pf_dir], Some(&sys_dir)),
            path_pwsh
        );
    }

    #[test]
    fn wrapper_script_enforces_utf8_and_captures_exit_code_in_finally() {
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("[Console]::OutputEncoding = $utf8NoBom"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("[Console]::InputEncoding = $utf8NoBom"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("$OutputEncoding = $utf8NoBom"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("& $__yonder_script"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("$LASTEXITCODE"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("$__yonder_err_before = $Error.Count"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("-not $__yonder_ok -or $Error.Count -gt $__yonder_err_before"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("finally {"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("WriteAllText($__yonder_exit"));
        assert!(WINDOWS_WRAPPER_SCRIPT.contains("exit $__yonder_code"));
    }

    #[test]
    fn custom_connector_env_windows_keeps_os_essentials_and_strips_secrets() {
        let map: HashMap<&str, &str> = [
            ("PATH", r"C:\Windows\System32"),
            ("SYSTEMROOT", r"C:\Windows"),
            ("COMSPEC", r"C:\Windows\System32\cmd.exe"),
            ("USERPROFILE", r"C:\Users\Alice"),
            ("TEMP", r"C:\Users\Alice\AppData\Local\Temp"),
            ("OPENAI_API_KEY", "sk-secret"),
            ("HTTPS_PROXY", "http://127.0.0.1:7890"),
        ]
        .into_iter()
        .collect();
        let env: HashMap<String, String> = custom_connector_env_windows(
            |k| map.get(k).map(|v| (*v).to_string()),
            Some(Path::new(r"C:\Yonder\runtime\bin")),
        )
        .into_iter()
        .collect();

        assert_eq!(env.get("SYSTEMROOT").map(String::as_str), Some(r"C:\Windows"));
        assert_eq!(
            env.get("COMSPEC").map(String::as_str),
            Some(r"C:\Windows\System32\cmd.exe")
        );
        assert_eq!(
            env.get("USERPROFILE").map(String::as_str),
            Some(r"C:\Users\Alice")
        );
        assert_eq!(
            env.get("TEMP").map(String::as_str),
            Some(r"C:\Users\Alice\AppData\Local\Temp")
        );
        assert_eq!(
            env.get("PATH").map(String::as_str),
            Some(r"C:\Yonder\runtime\bin;C:\Windows\System32")
        );
        assert_eq!(env.get("PYTHONUTF8").map(String::as_str), Some("1"));
        assert_eq!(env.get("PYTHONIOENCODING").map(String::as_str), Some("utf-8"));
        assert_eq!(env.get("PYTHONNOUSERSITE").map(String::as_str), Some("1"));
        assert!(!env.contains_key("OPENAI_API_KEY"));
        assert!(!env.contains_key("HTTPS_PROXY"));
    }

    #[test]
    fn custom_connector_env_windows_synthesizes_path_from_systemroot_when_missing() {
        let env: HashMap<String, String> = custom_connector_env_windows(
            |k| (k == "SYSTEMROOT").then(|| r"C:\Windows".to_string()),
            None,
        )
        .into_iter()
        .collect();
        assert_eq!(
            env.get("PATH").map(String::as_str),
            Some(r"C:\Windows\System32;C:\Windows")
        );
    }

    #[test]
    fn resolve_connector_entry_windows_routes_without_cmd() {
        let ps = Path::new(r"C:\Program Files\PowerShell\7\pwsh.exe");
        let rt_py = Path::new(r"C:\Yonder\rt\python.exe");
        let rt_node = Path::new(r"C:\Yonder\rt\node.exe");

        assert_eq!(
            resolve_connector_entry_windows(Path::new(r"C:\pkg\main.py"), Some(rt_py), Some(rt_node), ps),
            (rt_py.to_path_buf(), vec![OsString::from(r"C:\pkg\main.py")])
        );
        assert_eq!(
            resolve_connector_entry_windows(Path::new(r"C:\pkg\main.PY"), None, None, ps),
            (PathBuf::from("python.exe"), vec![OsString::from(r"C:\pkg\main.PY")])
        );
        for ext in ["mjs", "cjs", "js"] {
            let p = format!(r"C:\pkg\main.{ext}");
            assert_eq!(
                resolve_connector_entry_windows(Path::new(&p), Some(rt_py), Some(rt_node), ps),
                (rt_node.to_path_buf(), vec![OsString::from(&p)])
            );
        }
        assert_eq!(
            resolve_connector_entry_windows(Path::new(r"C:\pkg\main.ps1"), Some(rt_py), Some(rt_node), ps),
            (
                ps.to_path_buf(),
                vec![
                    OsString::from("-NoProfile"),
                    OsString::from("-NonInteractive"),
                    OsString::from("-ExecutionPolicy"),
                    OsString::from("Bypass"),
                    OsString::from("-File"),
                    OsString::from(r"C:\pkg\main.ps1"),
                ]
            )
        );
        assert_eq!(
            resolve_connector_entry_windows(Path::new(r"C:\pkg\tool.exe"), Some(rt_py), Some(rt_node), ps),
            (PathBuf::from(r"C:\pkg\tool.exe"), Vec::new())
        );
    }

    #[test]
    fn no_production_command_new_skips_windows_hidden_helper() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let allowlist = [
            "windows_process.rs",
            "browser_host.rs",
            "browser_official.rs",
            "browser_skill_setup.rs",
            "shell_elevation.rs",
        ];
        fn visit(dir: &Path, allowlist: &[&str], violations: &mut Vec<String>) {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    visit(&path, allowlist, violations);
                    continue;
                }
                let name = path.file_name().and_then(OsStr::to_str).unwrap_or("");
                if !name.ends_with(".rs")
                    || name.contains("_test")
                    || name == "tests.rs"
                    || allowlist.contains(&name)
                {
                    continue;
                }
                let content = fs::read_to_string(&path).unwrap();
                let prod = content.split("#[cfg(test)]").next().unwrap_or(&content);
                if prod.contains("Command::new(")
                    && !prod.contains("windows_process::")
                    && !prod.contains("CREATE_NO_WINDOW")
                    && !prod.contains("0x0800")
                {
                    violations.push(path.display().to_string());
                }
            }
        }
        let mut violations = Vec::new();
        visit(&src, &allowlist, &mut violations);
        assert!(
            violations.is_empty(),
            "production Command::new without windows_process helper: {violations:?}"
        );
    }
}
