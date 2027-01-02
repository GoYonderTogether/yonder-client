//! `yonder-env doctor`: for every component, is it there, is it the manifest version, and does a
//! minimal self-test pass. `quick` skips the self-test (cheap enough for a status poll); `full`
//! runs it and appends the result to `doctor.log`.

use crate::env_manifest::{Component, Manifest};
use crate::env_paths::{self as env_shell, progress as env_progress, Layout};
use crate::env_shims;
use crate::env_store::{now_iso, EnvJson};
use serde::Serialize;
use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Report {
    pub name: String,
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f32>,
}

fn report(name: &str, status: &'static str, version: Option<String>, detail: Option<String>) -> Report {
    Report { name: name.to_string(), status, version, detail, progress: None }
}

const LOG_LIMIT: usize = 256 * 1024;

/// Append a timestamped entry to `doctor.log`, keeping the file below a quarter megabyte.
pub fn log_line(layout: &Layout, text: &str) {
    let path = layout.doctor_log();
    let mut current = std::fs::read_to_string(&path).unwrap_or_default();
    current.push_str(&format!("[{}] {text}\n", now_iso()));
    if current.len() > LOG_LIMIT {
        let mut cut = current.len() - LOG_LIMIT / 2;
        while !current.is_char_boundary(cut) {
            cut += 1;
        }
        current = current[cut..].to_string();
    }
    let _ = std::fs::create_dir_all(&layout.root);
    let _ = std::fs::write(path, current);
}

fn missing_file(layout: &Layout, manifest: &Manifest, platform: &str, component: &Component, env: &EnvJson) -> Option<String> {
    let installed = env.components.get(&component.name)?;
    let entry = component.entry(platform)?;
    let dir = layout.component_dir(&component.name, &installed.version);
    if component.origin == "download" && !dir.is_dir() {
        return Some(format!("directory missing: {}", dir.display()));
    }
    for required in &entry.required_files {
        match layout.resolve(&dir, required) {
            Ok(path) if path.exists() => {}
            Ok(path) => return Some(format!("file missing: {}", path.display())),
            Err(error) => return Some(error),
        }
    }
    let planned = env_shims::plans(layout, manifest, platform, env);
    for shim in &entry.shims {
        match planned.iter().find(|p| p.name == shim.name) {
            None => return Some(format!("{}: target not found", shim.name)),
            Some(plan) if plan.script.is_none() && !plan.target.exists() => {
                return Some(format!("file missing: {}", plan.target.display()));
            }
            Some(_) => {}
        }
        if !layout.shim_file(&shim.name).is_file() {
            return Some(format!("shim missing: {}", layout.shim_file(&shim.name).display()));
        }
    }
    None
}

/// Presence and version checks, no processes started.
pub fn quick(layout: &Layout, manifest: &Manifest, platform: &str) -> Vec<Report> {
    let env = EnvJson::read(layout);
    let mut out = Vec::new();
    for component in &manifest.components {
        if component.entry(platform).is_none() {
            continue;
        }
        let name = component.name.as_str();
        let installed = env.components.get(name);
        let version = installed.map(|i| i.version.clone());
        if let Some(fraction) = env_progress::get(name) {
            let mut r = report(name, "downloading", version, None);
            r.progress = Some(fraction);
            out.push(r);
            continue;
        }
        let r = match installed {
            None => report(name, "missing", None, Some("not installed".into())),
            Some(i) if i.version != component.version => {
                report(name, "outdated", version, Some(format!("installed {}, expected {}", i.version, component.version)))
            }
            Some(_) => match missing_file(layout, manifest, platform, component, &env) {
                Some(detail) => report(name, "broken", version, Some(detail)),
                None if component.selftest.scripts_help && crate::env_scripts::scripts(layout).is_empty() => {
                    report(name, "broken", version, Some("no scripts in runtime/artifact-scripts".into()))
                }
                None => report(name, "ok", version, None),
            },
        };
        out.push(r);
    }
    out
}

/// `quick`, then the self-test of every component that passed it. Written to `doctor.log`.
pub fn full(layout: &Layout, manifest: &Manifest, platform: &str) -> Vec<Report> {
    let mut reports = quick(layout, manifest, platform);
    let env = EnvJson::read(layout);
    for r in reports.iter_mut().filter(|r| r.status == "ok") {
        let component = manifest.component(&r.name).expect("component from the manifest");
        if let Err(detail) = selftest(layout, manifest, platform, component, &env) {
            r.status = "broken";
            r.detail = Some(detail);
        }
    }
    let lines: Vec<String> = reports
        .iter()
        .map(|r| format!("  {:<18}{:<12}{} {}", r.name, r.status, r.version.as_deref().unwrap_or("-"), r.detail.as_deref().unwrap_or("")))
        .collect();
    log_line(layout, &format!("doctor {platform}\n{}", lines.join("\n")));
    reports
}

pub fn ok(reports: &[Report]) -> bool {
    reports.iter().all(|r| r.status == "ok")
}

fn selftest(layout: &Layout, manifest: &Manifest, platform: &str, component: &Component, env: &EnvJson) -> Result<(), String> {
    let test = &component.selftest;
    let timeout = Duration::from_secs(test.timeout_sec.unwrap_or(60));
    if test.scripts_help {
        for (interpreter, script) in crate::env_scripts::scripts(layout) {
            if cfg!(windows) && interpreter == "sh" {
                continue;
            }
            let mut argv = vec![interpreter.to_string(), script.to_string_lossy().into_owned(), "--help".into()];
            if interpreter == "sh" {
                argv[0] = "sh".into();
            }
            run_argv(layout, manifest, platform, env, &argv, Duration::from_secs(30))
                .map_err(|e| format!("{} --help: {e}", script.file_name().unwrap_or_default().to_string_lossy()))?;
        }
        return Ok(());
    }
    if test.argv.is_empty() {
        return Ok(());
    }
    run_argv(layout, manifest, platform, env, &test.argv, timeout)
}

/// Run `argv` with the terminal environment. `argv[0]` is a shim name from `runtime/bin`; on
/// Windows the shim's real target is started directly (a `.cmd` cannot carry arbitrary arguments).
fn run_argv(layout: &Layout, manifest: &Manifest, platform: &str, env: &EnvJson, argv: &[String], timeout: Duration) -> Result<(), String> {
    let mut command;
    let mut extra: Vec<(String, String)> = Vec::new();
    let shim = layout.shim_file(&argv[0]);
    if cfg!(windows) {
        let plans = env_shims::plans(layout, manifest, platform, env);
        let plan = plans
            .iter()
            .find(|p| p.name == argv[0])
            .ok_or_else(|| format!("{} is not installed", argv[0]))?;
        if let Some((runner, script)) = &plan.script {
            let runner_plan = plans
                .iter()
                .find(|p| &p.name == runner && p.script.is_none())
                .ok_or_else(|| format!("{runner} is not installed"))?;
            command = Command::new(&runner_plan.target);
            command.arg(script);
            extra = runner_plan.env.clone();
            extra.extend(plan.env.clone());
        } else {
            command = Command::new(&plan.target);
            extra = plan.env.clone();
        }
    } else if shim.is_file() {
        command = Command::new(&shim);
    } else if argv[0] == "sh" {
        command = Command::new("/bin/sh");
    } else {
        return Err(format!("{} is not installed", argv[0]));
    }
    command.args(&argv[1..]).current_dir(&layout.root);
    crate::windows_process::hide_console(&mut command);
    env_shell::apply_with(&mut command, layout);
    for (key, value) in extra {
        let merged = match std::env::var(&key) {
            Ok(old) if !old.is_empty() => format!("{value};{old}"),
            _ => value,
        };
        command.env(key, merged);
    }
    run_captured(command, timeout)
}

fn run_captured(mut command: Command, timeout: Duration) -> Result<(), String> {
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| format!("cannot start: {e}"))?;
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut text = String::new();
            if let Some(mut pipe) = pipe {
                let mut bytes = Vec::new();
                let _ = pipe.read_to_end(&mut bytes);
                text = String::from_utf8_lossy(&bytes).into_owned();
            }
            text
        })
    };
    let out = drain(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err = drain(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if start.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("timed out after {}s", timeout.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(40));
    };
    let (stdout, stderr) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if status.success() {
        return Ok(());
    }
    let line = stderr.lines().chain(stdout.lines()).find(|l| !l.trim().is_empty()).unwrap_or("no output");
    Err(format!("exit {}: {}", status.code().unwrap_or(-1), line.chars().take(300).collect::<String>()))
}

#[cfg(test)]
#[path = "env_doctor_test.rs"]
mod tests;
