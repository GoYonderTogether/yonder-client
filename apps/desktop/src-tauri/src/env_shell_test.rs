use super::*;
use crate::shell_test_support::{args, run_shell, sandbox};
use serde_json::json;
use std::path::PathBuf;

fn get<'a>(vars: &'a [(&'static str, OsString)], key: &str) -> &'a OsString {
    &vars.iter().find(|(k, _)| *k == key).unwrap().1
}

#[test]
fn path_gets_the_runtime_bin_first_and_keeps_the_original() {
    let layout = Layout::new(PathBuf::from("/rt"));
    let original = std::env::join_paths(["/usr/bin", "/bin"]).unwrap();
    let vars = vars(&layout, Some(original));
    let parts: Vec<PathBuf> = std::env::split_paths(get(&vars, "PATH")).collect();
    assert_eq!(parts, vec![PathBuf::from("/rt/bin"), PathBuf::from("/usr/bin"), PathBuf::from("/bin")]);
    assert_eq!(get(&vars, "YONDER_RUNTIME"), "/rt");
    assert_eq!(get(&vars, "YONDER_ARTIFACT_SCRIPTS"), &PathBuf::from("/rt/artifact-scripts").into_os_string());
    assert_eq!(get(&vars, "PLAYWRIGHT_BROWSERS_PATH"), &PathBuf::from("/rt/components/playwright-browsers").into_os_string());
    assert_eq!(get(&vars, "PYTHONNOUSERSITE"), "1");
}

#[test]
fn a_missing_parent_path_still_yields_the_bin_directory() {
    let vars = vars(&Layout::new(PathBuf::from("/rt")), None);
    assert_eq!(get(&vars, "PATH"), &PathBuf::from("/rt/bin").into_os_string());
}

#[cfg(unix)]
#[test]
fn a_spawned_command_sees_the_variables() {
    let layout = Layout::new(std::env::temp_dir().join("yonder-env-shell-spawn"));
    let mut command = Command::new("/bin/sh");
    command.args(["-c", "printf '%s|%s|%s|%s' \"$PATH\" \"$YONDER_RUNTIME\" \"$PYTHONNOUSERSITE\" \"$PLAYWRIGHT_BROWSERS_PATH\""]);
    apply_with(&mut command, &layout);
    let output = String::from_utf8(command.output().unwrap().stdout).unwrap();
    let fields: Vec<&str> = output.split('|').collect();
    assert!(fields[0].starts_with(&format!("{}:", layout.bin().display())), "{}", fields[0]);
    assert_eq!(fields[1], layout.root.to_string_lossy());
    assert_eq!(fields[2], "1");
    assert!(fields[3].ends_with("components/playwright-browsers"));
}

/// The real terminal path: a command started by the runner (`shell_process::spawn`) gets the
/// runtime bin in front of PATH.
#[cfg(unix)]
#[test]
fn the_terminal_runner_injects_the_runtime() {
    let (runner, root) = sandbox("env-inject");
    let result = run_shell(&runner, "printf '%s' \"$PATH\"; printf '|%s' \"$YONDER_RUNTIME\"", args(json!({}))).unwrap();
    let output = result["output"].as_str().unwrap().to_owned();
    let expected = runtime_root().unwrap();
    let (path, runtime) = output.split_once('|').unwrap();
    assert_eq!(runtime, expected.to_string_lossy());
    assert!(path.starts_with(&format!("{}:", expected.join("bin").display())), "{path}");
    let _ = std::fs::remove_dir_all(root);
}
