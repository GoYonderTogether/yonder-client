//! Where the runtime lives. One root, everything else inside it (interface agreement, "路径").
//!
//! The root is Tauri's `app_local_data_dir()` + `runtime`. The CLI mode runs without an app
//! handle, so [`default_runtime_root`] computes the same directory from the bundle identifier.
//! `YONDER_RUNTIME_ROOT` overrides the root. It exists for tests and for installing into a
//! scratch directory; the app never sets it.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub(crate) const LOCAL_DEBUG_PROFILE: bool = matches!(option_env!("YONDER_LOCAL_DEBUG_PROFILE"), Some(value) if matches!(value.as_bytes(), [b'1']));
pub(crate) const IDENTIFIER: &str = if LOCAL_DEBUG_PROFILE {
    "dev.yonder.desktop.local-debug"
} else {
    "dev.yonder.desktop"
};
static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// The app records its own `app_local_data_dir()/runtime` once at startup.
pub fn set_runtime_root(root: PathBuf) {
    let _ = ROOT.set(root);
}

pub fn runtime_root() -> Option<PathBuf> {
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
    let folder = if LOCAL_DEBUG_PROFILE {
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
