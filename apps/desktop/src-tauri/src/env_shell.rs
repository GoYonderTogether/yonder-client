//! The environment a `computer_shell` child gets so it finds the runtime (interface agreement,
//! "终端命令的环境"). Only the child's own environment changes: no shell profile, registry key or
//! system PATH is touched.

use crate::env_paths::{runtime_root, Layout};
use std::ffi::OsString;
use std::process::Command;

/// Variables added to a child, given the parent's `PATH`.
pub fn vars(layout: &Layout, path: Option<OsString>) -> Vec<(&'static str, OsString)> {
    let mut entries = vec![layout.bin()];
    if let Some(path) = &path {
        entries.extend(std::env::split_paths(path));
    }
    let joined = std::env::join_paths(entries).unwrap_or_else(|_| layout.bin().into_os_string());
    vec![
        ("PATH", joined),
        ("YONDER_RUNTIME", layout.root.clone().into_os_string()),
        ("YONDER_ARTIFACT_SCRIPTS", layout.scripts().into_os_string()),
        ("PLAYWRIGHT_BROWSERS_PATH", layout.browsers().into_os_string()),
        ("PYTHONNOUSERSITE", OsString::from("1")),
    ]
}

pub fn apply_with(command: &mut Command, layout: &Layout) {
    for (key, value) in vars(layout, std::env::var_os("PATH")) {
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
mod tests;
