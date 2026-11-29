//! `artifact-scripts`: the gate scripts that ship with the app (apps/desktop/artifact-scripts) are
//! copied into `runtime/artifact-scripts/` at every app start and by `yonder-env repair`.

use crate::env_paths::Layout;
use std::fs;
use std::path::{Path, PathBuf};

/// Where the app's resource copy lives. `YONDER_ARTIFACT_SCRIPTS_SRC` overrides it (tests, dev).
pub fn source_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("YONDER_ARTIFACT_SCRIPTS_SRC").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let exe = std::env::current_exe().ok()?;
    let exe_dir = exe.parent()?;
    let mut candidates = vec![
        // macOS bundle: Contents/MacOS/<bin> -> Contents/Resources
        exe_dir.join("../Resources/artifact-scripts"),
        // Windows: resources sit beside the executable
        exe_dir.join("artifact-scripts"),
        // Linux packages: <prefix>/bin/<bin> -> <prefix>/lib/<productName>
        exe_dir.join("../lib/Yonder/artifact-scripts"),
    ];
    // Running from a source checkout (cargo run / cargo test).
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../artifact-scripts"));
    candidates.into_iter().find(|dir| dir.is_dir())
}

const SKIP: [&str; 3] = ["node_modules", ".git", "tests"];

fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("create {}: {e}", to.display()))?;
    for entry in fs::read_dir(from).map_err(|e| format!("read {}: {e}", from.display()))?.flatten() {
        let name = entry.file_name();
        if SKIP.iter().any(|s| name == *s) {
            continue;
        }
        let target = to.join(&name);
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            copy_tree(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target).map_err(|e| format!("copy {}: {e}", target.display()))?;
        }
    }
    Ok(())
}

/// Replace `runtime/artifact-scripts` with a copy of `from`.
pub fn sync_from(layout: &Layout, from: &Path) -> Result<(), String> {
    let target = layout.scripts();
    let staging = layout.root.join(format!(".artifact-scripts-{}", std::process::id()));
    let _ = fs::remove_dir_all(&staging);
    copy_tree(from, &staging)?;
    let _ = fs::remove_dir_all(&target);
    fs::rename(&staging, &target).map_err(|e| format!("install {}: {e}", target.display()))
}

pub fn sync(layout: &Layout) -> Result<(), String> {
    let from = source_dir().ok_or("artifact-scripts not found in the app resources")?;
    sync_from(layout, &from)
}

/// Top-level scripts the self-test runs with `--help`: (interpreter shim, file).
pub fn scripts(layout: &Layout) -> Vec<(&'static str, PathBuf)> {
    let mut found = Vec::new();
    if let Ok(read) = fs::read_dir(layout.scripts()) {
        for entry in read.flatten() {
            let path = entry.path();
            let interpreter = match path.extension().and_then(|e| e.to_str()) {
                Some("mjs") => "node",
                Some("py") => "python3",
                Some("sh") => "sh",
                _ => continue,
            };
            found.push((interpreter, path));
        }
    }
    found.sort_by(|a, b| a.1.cmp(&b.1));
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::env_test_support::temp_layout;

    #[test]
    fn sync_copies_scripts_and_skips_dev_directories() {
        let layout = temp_layout("scripts");
        let from = layout.root.join("src");
        fs::create_dir_all(from.join("node_modules/x")).unwrap();
        fs::create_dir_all(from.join("tests")).unwrap();
        fs::create_dir_all(from.join("lib")).unwrap();
        fs::write(from.join("a.mjs"), "1").unwrap();
        fs::write(from.join("lib/b.py"), "2").unwrap();
        fs::write(from.join("tests/t.mjs"), "3").unwrap();
        fs::create_dir_all(layout.scripts()).unwrap();
        fs::write(layout.scripts().join("stale.py"), "old").unwrap();
        sync_from(&layout, &from).unwrap();
        assert!(layout.scripts().join("a.mjs").is_file());
        assert!(layout.scripts().join("lib/b.py").is_file());
        assert!(!layout.scripts().join("node_modules").exists());
        assert!(!layout.scripts().join("tests").exists());
        assert!(!layout.scripts().join("stale.py").exists());
        assert_eq!(scripts(&layout).len(), 1);
    }
}
