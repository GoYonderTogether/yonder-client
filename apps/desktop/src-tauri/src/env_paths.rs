//! Where the runtime lives. One root, everything else inside it (interface agreement, "路径").
//!
//! The root is Tauri's `app_local_data_dir()` + `runtime`. The CLI mode runs without an app
//! handle, so [`default_runtime_root`] computes the same directory from the bundle identifier.
//! `YONDER_RUNTIME_ROOT` overrides the root. It exists for tests and for installing into a
//! scratch directory; the app never sets it.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

pub(crate) const LOCAL_DEBUG_PROFILE: bool = matches!(option_env!("YONDER_LOCAL_DEBUG_PROFILE"), Some(value) if matches!(value.as_bytes(), [b'1']));
pub(crate) const INTERNAL: bool = option_env!("YONDER_INTERNAL_DESKTOP_ID").is_some();
pub(crate) const FILE_ROOT: &str = if INTERNAL { "Yonder Internal" } else { "Yonder" };
pub(crate) const IDENTIFIER: &str = if let Some(id) = option_env!("YONDER_INTERNAL_DESKTOP_ID") {
    id
} else if LOCAL_DEBUG_PROFILE {
    match option_env!("YONDER_DEBUG_BUNDLE_ID") {
        Some(id) => id,
        None => "dev.yonder.desktop.local-debug",
    }
} else {
    "dev.yonder.desktop"
};
static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// The app records its own `app_local_data_dir()/runtime` once at startup.
pub fn set_runtime_root(root: PathBuf) {
    let _ = ROOT.set(root);
}

pub fn runtime_root() -> Option<PathBuf> {
    if INTERNAL {
        return default_runtime_root();
    }
    if let Some(root) = std::env::var_os("YONDER_RUNTIME_ROOT").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(root));
    }
    ROOT.get().cloned().or_else(default_runtime_root)
}

/// `app_local_data_dir()` for [`IDENTIFIER`] without Tauri: the bundle-scoped directory where the
/// app keeps its managed runtime (`runtime/`). Custom connector packages live separately under
/// [`crate::custom_connectors::base_dir`] (`Yonder/connectors/`) per the `connector-builder` skill.
pub fn app_local_data_root() -> Option<PathBuf> {
    let home = || {
        std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    let base = if cfg!(target_os = "macos") {
        home()?.join("Library").join("Application Support")
    } else if cfg!(windows) {
        PathBuf::from(std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty())?)
    } else {
        match std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            Some(dir) => PathBuf::from(dir),
            None => home()?.join(".local").join("share"),
        }
    };
    Some(base.join(IDENTIFIER))
}

/// `app_local_data_dir()/runtime` without Tauri.
pub fn default_runtime_root() -> Option<PathBuf> {
    app_local_data_root().map(|root| root.join("runtime"))
}

/// The task directory root users see: `~/Yonder` (`%USERPROFILE%\Yonder` on Windows).
pub fn tasks_root() -> Option<PathBuf> {
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let folder = if INTERNAL {
        FILE_ROOT
    } else if LOCAL_DEBUG_PROFILE {
        "Yonder Debug"
    } else {
        "Yonder"
    };
    std::env::var_os(home)
        .filter(|v| !v.is_empty())
        .map(|h| PathBuf::from(h).join(folder))
}

/// All paths below one runtime root. Tests build one on a temp directory.
#[derive(Debug, Clone)]
pub struct Layout {
    pub root: PathBuf,
}

impl Layout {
    pub fn new(root: PathBuf) -> Layout {
        Layout { root }
    }

    pub fn current() -> Option<Layout> {
        runtime_root().map(Layout::new)
    }

    pub fn bin(&self) -> PathBuf {
        self.root.join("bin")
    }
    pub fn components(&self) -> PathBuf {
        self.root.join("components")
    }
    pub fn component_dir(&self, name: &str, version: &str) -> PathBuf {
        self.components().join(name).join(version)
    }
    pub fn browsers(&self) -> PathBuf {
        self.components().join("playwright-browsers")
    }
    pub fn scripts(&self) -> PathBuf {
        self.root.join("artifact-scripts")
    }
    pub fn downloads(&self) -> PathBuf {
        self.root.join("cache").join("downloads")
    }
    pub fn env_json(&self) -> PathBuf {
        self.root.join("env.json")
    }
    pub fn doctor_log(&self) -> PathBuf {
        self.root.join("doctor.log")
    }

    /// Manifest paths: `@runtime/x` and `@browsers/x` are absolute anchors; anything else sits in
    /// the component directory `base`. The path must stay inside its anchor.
    pub fn resolve(&self, base: &Path, rel: &str) -> Result<PathBuf, String> {
        let (anchor, rest) = if let Some(rest) = rel.strip_prefix("@runtime/") {
            (self.root.clone(), rest)
        } else if let Some(rest) = rel.strip_prefix("@browsers/") {
            (self.browsers(), rest)
        } else {
            (base.to_path_buf(), rel)
        };
        let mut out = anchor;
        for part in rest.split('/').filter(|p| !p.is_empty() && *p != ".") {
            if part == ".." || part.contains('\\') || part.contains(':') {
                return Err(format!("path escapes its directory: {rel}"));
            }
            out.push(part);
        }
        Ok(out)
    }

    /// Shim file name for a command on this platform.
    pub fn shim_file(&self, name: &str) -> PathBuf {
        self.bin().join(if cfg!(windows) {
            format!("{name}.cmd")
        } else {
            name.to_string()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_anchors_and_refuses_escapes() {
        let layout = Layout::new(PathBuf::from("/r"));
        let base = layout.component_dir("node", "22");
        assert_eq!(
            layout.resolve(&base, "bin/node").unwrap(),
            base.join("bin").join("node")
        );
        assert_eq!(
            layout.resolve(&base, "@runtime/node_modules/x").unwrap(),
            PathBuf::from("/r/node_modules/x")
        );
        assert_eq!(
            layout.resolve(&base, "@browsers/a").unwrap(),
            PathBuf::from("/r/components/playwright-browsers/a")
        );
        assert!(layout.resolve(&base, "../x").is_err());
        assert!(layout.resolve(&base, "@runtime/../x").is_err());
    }

    #[test]
    fn default_root_ends_in_the_agreed_place() {
        let root = default_runtime_root().expect("home is set in tests");
        assert!(root.ends_with(Path::new("dev.yonder.desktop").join("runtime")));
        if cfg!(target_os = "macos") {
            assert!(root
                .to_string_lossy()
                .contains("Library/Application Support/dev.yonder.desktop/runtime"));
        }
    }

    #[test]
    fn custom_connector_packages_live_in_the_app_data_directory() {
        let data = app_local_data_root().expect("home is set in tests");
        assert!(data.ends_with("dev.yonder.desktop"));
        assert_eq!(default_runtime_root().unwrap(), data.join("runtime"));
        // The connector-builder skill and 03-自建连接器规范 place Bot-written packages under
        // `<app data>/Yonder/connectors/<slug>/` (via `custom_connectors::base_dir()`), separate
        // from the Tauri bundle identifier directory used by the runtime.
        let packages = crate::custom_connectors::packages_root().unwrap();
        assert_eq!(
            packages,
            crate::custom_connectors::base_dir().unwrap().join("connectors")
        );
        assert!(packages.ends_with(Path::new("Yonder").join("connectors")));
        if cfg!(target_os = "macos") {
            assert!(packages
                .to_string_lossy()
                .contains("Library/Application Support/Yonder/connectors"));
        }
    }
}

// ---------------------------------------------------------------------------
// Child environment setup (`computer_shell`)
// ---------------------------------------------------------------------------

/// Variables added to a child, given the parent's `PATH`.
pub fn vars(layout: &Layout, path: Option<OsString>) -> Vec<(&'static str, OsString)> {
    let mut entries = vec![layout.bin()];
    if let Some(path) = &path {
        entries.extend(std::env::split_paths(path));
    }
    let joined = std::env::join_paths(entries).unwrap_or_else(|_| layout.bin().into_os_string());
    let mut out = vec![
        ("PATH", joined),
        ("YONDER_RUNTIME", layout.root.clone().into_os_string()),
        ("YONDER_ARTIFACT_SCRIPTS", layout.scripts().into_os_string()),
        ("PLAYWRIGHT_BROWSERS_PATH", layout.browsers().into_os_string()),
        ("PYTHONNOUSERSITE", OsString::from("1")),
    ];
    #[cfg(windows)]
    {
        out.push(("PYTHONUTF8", OsString::from("1")));
        out.push(("PYTHONIOENCODING", OsString::from("utf-8")));
    }
    out
}

pub fn apply_with(command: &mut Command, layout: &Layout) {
    #[allow(unused_mut)]
    let mut env_vars = vars(layout, std::env::var_os("PATH"));
    #[cfg(windows)]
    {
        if let Some(platform) = crate::env_manifest::platform_key() {
            let manifest = crate::env_manifest::Manifest::embedded();
            let installed = crate::env_store::EnvJson::read(layout);
            let plans = crate::env_shims::plans(layout, &manifest, platform, &installed);
            // Put real `.exe` parent directories ahead of `runtime/bin` so `python`, `node`, and
            // `soffice` bypass `.cmd` shim hops on Windows while keeping shims intact for tools
            // like `pdftoppm` and `yonder-env`.
            let mut exe_dirs: Vec<PathBuf> = Vec::new();
            let mut seen_env = std::collections::BTreeSet::new();
            for plan in &plans {
                if plan.script.is_none() && plan.target.is_file() {
                    if let Some(parent) = plan.target.parent() {
                        let dir = parent.to_path_buf();
                        if !exe_dirs.contains(&dir) {
                            exe_dirs.push(dir);
                        }
                    }
                }
                for (key, value) in &plan.env {
                    if seen_env.insert((key.clone(), value.clone())) {
                        let merged = match std::env::var(key) {
                            Ok(old) if !old.is_empty() => format!("{value};{old}"),
                            _ => value.clone(),
                        };
                        command.env(key, merged);
                    }
                }
            }
            if !exe_dirs.is_empty() {
                if let Some((_, path_val)) = env_vars.iter_mut().find(|(k, _)| *k == "PATH") {
                    let mut combined = exe_dirs;
                    combined.extend(std::env::split_paths(&*path_val));
                    if let Ok(joined) = std::env::join_paths(combined) {
                        *path_val = joined;
                    }
                }
            }
        }
    }
    for (key, value) in env_vars {
        command.env(key, value);
    }
}

/// Add the runtime environment to a command that is about to start.
pub fn apply(command: &mut Command) {
    if let Some(root) = runtime_root() {
        apply_with(command, &Layout::new(root));
    }
}

#[cfg(test)]
#[path = "env_shell_test.rs"]
mod shell_tests;

// ---------------------------------------------------------------------------
// Live install progress
// ---------------------------------------------------------------------------

pub mod progress {
    use std::collections::BTreeMap;
    use std::sync::{Mutex, OnceLock};

    type Notifier = Box<dyn Fn() + Send + Sync>;

    static STATE: Mutex<BTreeMap<String, f32>> = Mutex::new(BTreeMap::new());
    static NOTIFIER: OnceLock<Notifier> = OnceLock::new();
    static LAST: Mutex<BTreeMap<String, f32>> = Mutex::new(BTreeMap::new());

    pub fn set_notifier(notifier: Notifier) {
        let _ = NOTIFIER.set(notifier);
    }

    fn notify() {
        if let Some(notifier) = NOTIFIER.get() {
            notifier();
        }
    }

    /// Component is being installed, `fraction` in 0..=1.
    pub fn set(name: &str, fraction: f32) {
        let fraction = fraction.clamp(0.0, 1.0);
        STATE.lock().unwrap().insert(name.to_string(), fraction);
        let mut last = LAST.lock().unwrap();
        let previous = last.get(name).copied();
        if previous.is_none_or(|p| (fraction - p).abs() >= 0.03 || fraction >= 1.0) {
            last.insert(name.to_string(), fraction);
            drop(last);
            notify();
        }
    }

    pub fn finish(name: &str) {
        STATE.lock().unwrap().remove(name);
        LAST.lock().unwrap().remove(name);
        notify();
    }

    pub fn get(name: &str) -> Option<f32> {
        STATE.lock().unwrap().get(name).copied()
    }

    pub fn any_active() -> bool {
        !STATE.lock().unwrap().is_empty()
    }
}
