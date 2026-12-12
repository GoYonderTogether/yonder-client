//! Tauri side of the runtime: `env_status`, `env_ensure`, `env_repair` and the `env-changed`
//! event (interface agreement, "桌面端 Tauri 接口"). Only the `main` window may call them.
//!
//! Nothing is downloaded before the front end calls `env_ensure` (after login). The app start
//! itself only refreshes local files: the `yonder-env` shim and the artifact scripts.

use crate::env_doctor::{self, Report};
use crate::env_install;
use crate::env_manifest::{platform_key, Manifest};
use crate::env_paths::{progress as env_progress, set_runtime_root, Layout};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

static RUNNING: AtomicBool = AtomicBool::new(false);
static ATTEMPTED: AtomicBool = AtomicBool::new(false);
static DEFER_LARGE_COMPONENTS: AtomicBool = AtomicBool::new(true);
/// Result of the last full check (self-tests included), applied over the cheap status.
static LAST_FULL: Mutex<Vec<Report>> = Mutex::new(Vec::new());

#[derive(Serialize)]
pub struct EnvStatus {
    state: &'static str,
    components: Vec<Report>,
}

fn emit(app: &AppHandle) {
    let _ = app.emit_to("main", "env-changed", ());
}

/// App start: remember the runtime root, wire progress events, refresh local files.
pub fn setup(app: &AppHandle) {
    if let Ok(dir) = app.path().app_local_data_dir() {
        set_runtime_root(dir.join("runtime"));
    }
    let handle = app.clone();
    env_progress::set_notifier(Box::new(move || emit(&handle)));
    std::thread::spawn(|| {
        let (Some(layout), Some(platform)) = (Layout::current(), platform_key()) else { return };
        let manifest = Manifest::embedded();
        let _ = crate::env_scripts::sync(&layout);
        let _ = env_install::refresh_shims(&layout, &manifest, platform);
    });
}

fn status_now() -> EnvStatus {
    let (Some(layout), Some(platform)) = (Layout::current(), platform_key()) else {
        return EnvStatus { state: "unavailable", components: vec![] };
    };
    let mut components = env_doctor::quick(&layout, &Manifest::embedded(), platform);
    for report in components.iter_mut().filter(|r| r.status == "ok") {
        let failed = LAST_FULL.lock().unwrap().iter().find(|f| f.name == report.name && f.status == "broken" && f.version == report.version).cloned();
        if let Some(failed) = failed {
            report.status = "broken";
            report.detail = failed.detail;
        }
    }
    let busy = RUNNING.load(Ordering::SeqCst) || env_progress::any_active();
    let all_ok = components.iter().all(|c| c.status == "ok");
    if DEFER_LARGE_COMPONENTS.load(Ordering::SeqCst) {
        for report in components.iter_mut().filter(|r| r.status == "missing" && env_install::deferred_until_requested(&r.name)) {
            report.status = "deferred";
        }
    }
    let state = if busy || components.iter().any(|c| c.status == "downloading") {
        "preparing"
    } else if all_ok {
        "ready"
    } else if components.iter().all(|c| matches!(c.status, "ok" | "deferred")) {
        "on_demand"
    } else if !ATTEMPTED.load(Ordering::SeqCst) && components.iter().all(|c| matches!(c.status, "ok" | "missing" | "deferred")) {
        "preparing"
    } else {
        "needs_repair"
    };
    EnvStatus { state, components }
}

enum Job {
    Ensure { defer_large_components: bool },
    Repair(String),
}

fn start(app: &AppHandle, job: Job) {
    ATTEMPTED.store(true, Ordering::SeqCst);
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    DEFER_LARGE_COMPONENTS.store(matches!(&job, Job::Ensure { defer_large_components: true }), Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        if let (Some(layout), Some(platform)) = (Layout::current(), platform_key()) {
            let manifest = Manifest::embedded();
            emit(&app);
            match &job {
                Job::Ensure { defer_large_components } => {
                    drop(env_install::ensure_components(&layout, &manifest, platform, *defer_large_components));
                }
                Job::Repair(name) => drop(env_install::repair(&layout, &manifest, platform, name)),
            }
            let full = env_doctor::full(&layout, &manifest, platform);
            *LAST_FULL.lock().unwrap() = full;
        }
        RUNNING.store(false, Ordering::SeqCst);
        emit(&app);
    });
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" { Ok(()) } else { Err("permission_denied".into()) }
}

#[tauri::command]
pub async fn env_status(window: WebviewWindow) -> Result<EnvStatus, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(status_now).await.map_err(|_| "read_failed".to_string())
}

/// Idempotent: starts the background fetch and self-check when none is running.
#[tauri::command]
pub async fn env_ensure(app: AppHandle, window: WebviewWindow, defer_large_components: Option<bool>) -> Result<EnvStatus, String> {
    main_only(&window)?;
    start(&app, Job::Ensure { defer_large_components: defer_large_components.unwrap_or(false) });
    tauri::async_runtime::spawn_blocking(status_now).await.map_err(|_| "read_failed".to_string())
}

#[tauri::command]
pub async fn env_repair(app: AppHandle, window: WebviewWindow, component: String) -> Result<EnvStatus, String> {
    main_only(&window)?;
    start(&app, Job::Repair(component));
    tauri::async_runtime::spawn_blocking(status_now).await.map_err(|_| "read_failed".to_string())
}
