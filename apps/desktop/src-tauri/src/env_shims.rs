//! The commands in `runtime/bin`: `yonder-env`, `python3`, `python`, `node`, `soffice`, `pdftoppm`.
//!
//! Each is a small script (POSIX `sh` on Unix, `.cmd` on Windows). The `yonder-env` shim runs the
//! app binary in CLI mode and is rewritten at every app start, so it always points at the binary
//! that is running now. The others point at real files below `components/`; a component that
//! `extends` another (pywheels extends python, playwright extends node) adds its environment
//! variables to that component's shims.

use crate::env_manifest::{Component, Manifest, Shim};
use crate::env_paths::Layout;
use crate::env_store::EnvJson;
use std::path::{Path, PathBuf};

pub struct Plan {
    pub name: String,
    /// What the shim runs.
    pub target: PathBuf,
    /// For `runner` shims: the shim run first and the script it gets.
    pub script: Option<(String, PathBuf)>,
    /// Variables (name, value) put in front of whatever the caller has.
    pub env: Vec<(String, String)>,
}

fn expand(text: &str, layout: &Layout, component: &Path) -> String {
    text.replace("{component}", &component.to_string_lossy()).replace("{runtime}", &layout.root.to_string_lossy())
}

/// `find` rule: first file called `name` below `base` (depth <= 8), optionally inside `parent`.
pub fn find_file(base: &Path, name: &str, parent: Option<&str>, depth: usize) -> Option<PathBuf> {
    let mut dirs = std::fs::read_dir(base).ok()?.flatten().collect::<Vec<_>>();
    dirs.sort_by_key(|e| e.file_name());
    for entry in &dirs {
        let path = entry.path();
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if !is_dir && entry.file_name() == name && parent.is_none_or(|p| base.file_name().is_some_and(|n| n == p)) {
            return Some(path);
        }
    }
    if depth > 0 {
        for entry in &dirs {
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                if let Some(found) = find_file(&entry.path(), name, parent, depth - 1) {
                    return Some(found);
                }
            }
        }
    }
    None
}

fn target_of(layout: &Layout, component_dir: &Path, shim: &Shim) -> Result<PathBuf, String> {
    if let Some(path) = &shim.path {
        return layout.resolve(component_dir, path);
    }
    if let Some(name) = &shim.find {
        return find_file(component_dir, name, shim.parent.as_deref(), 8)
            .ok_or_else(|| format!("{name} not found below {}", component_dir.display()));
    }
    Err(format!("shim {} has no target", shim.name))
}

/// The plan for every shim of every installed component.
pub fn plans(layout: &Layout, manifest: &Manifest, platform: &str, env: &EnvJson) -> Vec<Plan> {
    let mut plans = Vec::new();
    for component in &manifest.components {
        let Some(installed) = env.components.get(&component.name) else { continue };
        let Some(entry) = component.entry(platform) else { continue };
        let dir = layout.component_dir(&component.name, &installed.version);
        for shim in &entry.shims {
            let mut plan = Plan { name: shim.name.clone(), target: PathBuf::new(), script: None, env: Vec::new() };
            if let (Some(runner), Some(script)) = (&shim.runner, &shim.script) {
                let script = script.replace("{scripts}", &layout.scripts().to_string_lossy());
                plan.script = Some((runner.clone(), PathBuf::from(script)));
                plan.target = layout.shim_file(runner);
            } else {
                match target_of(layout, &dir, shim) {
                    Ok(target) => plan.target = target,
                    Err(_) => continue,
                }
            }
            for extra in extenders(manifest, env, &component.name) {
                let extra_dir = layout.component_dir(&extra.name, &env.components[&extra.name].version);
                for (key, value) in &extra.shim_env {
                    plan.env.push((key.clone(), expand(value, layout, &extra_dir)));
                }
            }
            plans.push(plan);
        }
    }
    plans
}

fn extenders<'a>(manifest: &'a Manifest, env: &EnvJson, name: &str) -> Vec<&'a Component> {
    manifest
        .components
        .iter()
        .filter(|c| c.extends.as_deref() == Some(name) && env.components.contains_key(&c.name))
        .collect()
}

fn sh_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

pub fn unix_script(plan: &Plan) -> String {
    let mut out = String::from("#!/bin/sh\n# Written by yonder-env. Rewritten at every app start; do not edit.\n");
    for (key, value) in &plan.env {
        let q = sh_quote(value);
        out.push_str(&format!("export {key}={q}${{{key}:+:${{{key}}}}}\n"));
    }
    match &plan.script {
        Some((runner, script)) => out.push_str(&format!(
            "exec \"$(cd \"$(dirname \"$0\")\" && pwd)/{runner}\" \"${{YONDER_ARTIFACT_SCRIPTS:-{}}}/{}\" \"$@\"\n",
            script.parent().map(|p| p.to_string_lossy().replace('"', "")).unwrap_or_default(),
            script.file_name().unwrap_or_default().to_string_lossy(),
        )),
        None => out.push_str(&format!("exec {} \"$@\"\n", sh_quote(&plan.target.to_string_lossy()))),
    }
    out
}

pub fn windows_script(plan: &Plan) -> String {
    let mut out = String::from("@echo off\r\nrem Written by yonder-env. Rewritten at every app start; do not edit.\r\n");
    for (key, value) in &plan.env {
        out.push_str(&format!(
            "if defined {key} (set \"{key}={value};%{key}%\") else (set \"{key}={value}\")\r\n"
        ));
    }
    match &plan.script {
        Some((runner, script)) => out.push_str(&format!(
            "call \"%~dp0{runner}.cmd\" \"{}\" %*\r\nexit /b %ERRORLEVEL%\r\n",
            script.display()
        )),
        None => out.push_str(&format!("\"{}\" %*\r\nexit /b %ERRORLEVEL%\r\n", plan.target.display())),
    }
    out
}

pub fn env_script(exe: &Path, windows: bool) -> String {
    if windows {
        format!("@echo off\r\n\"{}\" env %*\r\nexit /b %ERRORLEVEL%\r\n", exe.display())
    } else {
        format!("#!/bin/sh\n# Written by yonder-env at app start.\nexec {} env \"$@\"\n", sh_quote(&exe.to_string_lossy()))
    }
}

fn write_shim(path: &Path, content: &str) -> Result<(), String> {
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, content).map_err(|e| format!("write {}: {e}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&temp, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("chmod {}: {e}", path.display()))?;
    }
    std::fs::rename(&temp, path).map_err(|e| format!("write {}: {e}", path.display()))
}

/// Write `yonder-env` (for `exe`) and every shim of the installed components.
pub fn write_all(layout: &Layout, manifest: &Manifest, platform: &str, env: &EnvJson, exe: &Path) -> Result<(), String> {
    std::fs::create_dir_all(layout.bin()).map_err(|e| format!("create bin: {e}"))?;
    write_shim(&layout.shim_file("yonder-env"), &env_script(exe, cfg!(windows)))?;
    for plan in plans(layout, manifest, platform, env) {
        let content = if cfg!(windows) { windows_script(&plan) } else { unix_script(&plan) };
        write_shim(&layout.shim_file(&plan.name), &content)?;
    }
    Ok(())
}

/// `write_all` for the running binary.
pub fn refresh(layout: &Layout, manifest: &Manifest, platform: &str) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("current exe: {e}"))?;
    write_all(layout, manifest, platform, &EnvJson::read(layout), &exe)
}

#[cfg(test)]
#[path = "env_shims_test.rs"]
mod tests;
