//! CLI mode: `<app binary> env <doctor|repair|list|paths>`. No window, no Tauri runtime. The
//! `runtime/bin/yonder-env` shim runs exactly this.
//!
//! Exit codes (interface agreement): 0 all good / repaired, 1 something is wrong or failed,
//! 2 bad usage.

use crate::env_doctor::{self, Report};
use crate::env_install;
use crate::env_manifest::{platform_key, Manifest};
use crate::env_paths::{self, progress as env_progress, Layout};
use serde_json::json;
use std::ffi::OsString;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// `Some(exit code)` when the arguments are an `env` command (already executed), `None` for a
/// normal app start.
pub fn dispatch(args: impl Iterator<Item = OsString>) -> Option<i32> {
    let args: Vec<String> = args.map(|a| a.to_string_lossy().into_owned()).collect();
    if args.first().map(String::as_str) != Some("env") {
        return None;
    }
    #[cfg(windows)]
    crate::env_console::attach();
    let Some(layout) = Layout::current() else {
        eprintln!("yonder-env: cannot locate the runtime directory (no home directory)");
        return Some(1);
    };
    let mut stdout = std::io::stdout();
    let mut stderr = std::io::stderr();
    Some(run(&args[1..], &layout, &Manifest::embedded(), platform_key(), &mut stdout, &mut stderr))
}

fn usage(err: &mut dyn Write) -> i32 {
    let _ = writeln!(err, "usage: yonder-env <doctor [--json] | ensure [--json] | repair <component|all> [--json] | list [--json] | paths [--json]>");
    2
}

pub fn run(
    args: &[String],
    layout: &Layout,
    manifest: &Manifest,
    platform: Option<&str>,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> i32 {
    let json_out = args.iter().any(|a| a == "--json");
    let words: Vec<&str> = args.iter().map(String::as_str).filter(|a| *a != "--json").collect();
    match words.as_slice() {
        ["paths"] => paths(layout, json_out, out),
        ["doctor"] | ["list"] => {
            let Some(platform) = platform else { return unsupported(json_out, out, err) };
            let full = words[0] == "doctor";
            let reports = if full { env_doctor::full(layout, manifest, platform) } else { env_doctor::quick(layout, manifest, platform) };
            print_reports(&reports, json_out, out);
            if full && !env_doctor::ok(&reports) { 1 } else { 0 }
        }
        // Not in the interface agreement: what the app does after login (install what is missing,
        // keep what is there). `repair` always starts from scratch.
        ["ensure"] => {
            let Some(platform) = platform else { return unsupported(json_out, out, err) };
            for (name, result) in env_install::ensure(layout, manifest, platform) {
                if let Err(error) = result {
                    let _ = writeln!(err, "{name}: FAILED\n{error}");
                }
            }
            let reports = env_doctor::full(layout, manifest, platform);
            print_reports(&reports, json_out, out);
            if env_doctor::ok(&reports) { 0 } else { 1 }
        }
        ["repair", name] => {
            let Some(platform) = platform else { return unsupported(json_out, out, err) };
            repair(layout, manifest, platform, name, json_out, out, err)
        }
        _ => usage(err),
    }
}

fn unsupported(json_out: bool, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let _ = writeln!(err, "yonder-env: this platform is not supported");
    if json_out {
        let _ = writeln!(out, "{}", json!({"ok": false, "components": []}));
    }
    1
}

fn paths(layout: &Layout, json_out: bool, out: &mut dyn Write) -> i32 {
    let tasks = env_paths::tasks_root().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let bin = layout.bin().to_string_lossy().into_owned();
    let root = layout.root.to_string_lossy().into_owned();
    if json_out {
        let _ = writeln!(out, "{}", json!({"runtime": root, "bin": bin, "tasks": tasks}));
    } else {
        let _ = writeln!(out, "runtime: {root}\nbin: {bin}\ntasks: {tasks}");
    }
    0
}

fn print_reports(reports: &[Report], json_out: bool, out: &mut dyn Write) {
    if json_out {
        let value = json!({"ok": env_doctor::ok(reports), "components": reports});
        let _ = writeln!(out, "{value}");
        return;
    }
    for r in reports {
        let _ = writeln!(
            out,
            "{:<18}{:<12}{}{}",
            r.name,
            r.status,
            r.version.as_deref().unwrap_or("-"),
            r.detail.as_ref().map(|d| format!("  ({d})")).unwrap_or_default()
        );
    }
}

fn repair(layout: &Layout, manifest: &Manifest, platform: &str, name: &str, json_out: bool, out: &mut dyn Write, err: &mut dyn Write) -> i32 {
    let done = Arc::new(AtomicBool::new(false));
    let printer = {
        let done = done.clone();
        let names: Vec<String> = manifest.components.iter().map(|c| c.name.clone()).collect();
        std::thread::spawn(move || {
            let mut last = String::new();
            while !done.load(Ordering::SeqCst) {
                for n in &names {
                    if let Some(f) = env_progress::get(n) {
                        let line = format!("{n}: {}%", (f * 100.0) as u32);
                        if line != last {
                            eprintln!("{line}");
                            last = line;
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(500));
            }
        })
    };
    let results = env_install::repair(layout, manifest, platform, name);
    done.store(true, Ordering::SeqCst);
    let _ = printer.join();
    let tested = env_doctor::full(layout, manifest, platform);
    let mut ok = true;
    let mut components = Vec::new();
    for (component, result) in &results {
        match result {
            Err(error) => {
                ok = false;
                let _ = writeln!(err, "{component}: FAILED\n{error}");
                components.push(json!({"name": component, "status": "failed", "detail": error}));
            }
            Ok(()) => {
                let report = tested.iter().find(|r| &r.name == component);
                let status = report.map(|r| r.status).unwrap_or("missing");
                if status != "ok" {
                    ok = false;
                    let _ = writeln!(err, "{component}: self-test failed: {}", report.and_then(|r| r.detail.clone()).unwrap_or_default());
                }
                components.push(json!({"name": component, "status": status, "detail": report.and_then(|r| r.detail.clone())}));
            }
        }
    }
    if json_out {
        let _ = writeln!(out, "{}", json!({"ok": ok, "components": components}));
    } else {
        for c in &components {
            let _ = writeln!(out, "{}: {}", c["name"].as_str().unwrap_or(""), c["status"].as_str().unwrap_or(""));
        }
    }
    if ok { 0 } else { 1 }
}

#[cfg(test)]
#[path = "env_cli_test.rs"]
mod tests;
