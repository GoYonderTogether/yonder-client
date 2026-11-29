use super::*;
use crate::env_test_support::temp_layout;

fn plan(env: &[(&str, &str)], script: Option<(&str, &str)>) -> Plan {
    Plan {
        name: "python3".into(),
        target: PathBuf::from("/rt/components/python/3.12/bin/python3"),
        script: script.map(|(r, s)| (r.to_string(), PathBuf::from(s))),
        env: env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
    }
}

#[test]
fn unix_shim_execs_the_target_and_prepends_extra_variables() {
    let text = unix_script(&plan(&[("PYTHONPATH", "/rt/components/pywheels/1/site-packages")], None));
    assert!(text.starts_with("#!/bin/sh\n"));
    assert!(text.contains("export PYTHONPATH='/rt/components/pywheels/1/site-packages'${PYTHONPATH:+:${PYTHONPATH}}\n"));
    assert!(text.ends_with("exec '/rt/components/python/3.12/bin/python3' \"$@\"\n"));
}

#[test]
fn unix_shim_quotes_paths_with_spaces_and_quotes() {
    let mut p = plan(&[], None);
    p.target = PathBuf::from("/Users/O'Neil/Library/Application Support/x/python3");
    assert!(unix_script(&p).contains("exec '/Users/O'\\''Neil/Library/Application Support/x/python3' \"$@\""));
}

#[test]
fn windows_shim_uses_a_cmd_with_exit_code_and_guarded_variables() {
    let text = windows_script(&plan(&[("NODE_PATH", "C:\\rt\\node_modules")], None));
    assert!(text.starts_with("@echo off\r\n"));
    assert!(text.contains("if defined NODE_PATH (set \"NODE_PATH=C:\\rt\\node_modules;%NODE_PATH%\") else (set \"NODE_PATH=C:\\rt\\node_modules\")\r\n"));
    assert!(text.contains("%*\r\nexit /b %ERRORLEVEL%\r\n"));
}

#[test]
fn script_shims_run_through_the_runner_shim() {
    let p = plan(&[], Some(("python3", "/rt/artifact-scripts/pdftoppm_shim.py")));
    let unix = unix_script(&p);
    assert!(unix.contains("/python3\" \"${YONDER_ARTIFACT_SCRIPTS:-/rt/artifact-scripts}/pdftoppm_shim.py\" \"$@\""), "{unix}");
    let windows = windows_script(&p);
    assert!(windows.contains("call \"%~dp0python3.cmd\" \"/rt/artifact-scripts/pdftoppm_shim.py\" %*"), "{windows}");
}

#[test]
fn yonder_env_shim_calls_the_app_binary_in_cli_mode() {
    assert_eq!(
        env_script(Path::new("/Applications/Yonder.app/Contents/MacOS/yonder-desktop"), false),
        "#!/bin/sh\n# Written by yonder-env at app start.\nexec '/Applications/Yonder.app/Contents/MacOS/yonder-desktop' env \"$@\"\n"
    );
    assert_eq!(env_script(Path::new("C:\\Yonder\\yonder.exe"), true), "@echo off\r\n\"C:\\Yonder\\yonder.exe\" env %*\r\nexit /b %ERRORLEVEL%\r\n");
}

#[test]
fn find_file_honours_the_parent_directory_and_depth() {
    let layout = temp_layout("find");
    let deep = layout.root.join("opt/libreoffice26.8/program");
    std::fs::create_dir_all(&deep).unwrap();
    std::fs::create_dir_all(layout.root.join("opt/other")).unwrap();
    std::fs::write(deep.join("soffice"), "").unwrap();
    std::fs::write(layout.root.join("opt/other/soffice"), "").unwrap();
    assert_eq!(find_file(&layout.root, "soffice", Some("program"), 8), Some(deep.join("soffice")));
    assert!(find_file(&layout.root, "soffice", Some("bin"), 8).is_none());
    assert!(find_file(&layout.root, "soffice", Some("program"), 1).is_none());
}

#[cfg(unix)]
#[test]
fn a_rewritten_yonder_env_shim_points_at_the_new_binary() {
    let fx = crate::env_test_support::fixture("shimexe");
    let env = EnvJson::default();
    write_all(&fx.layout, &fx.manifest, fx.platform, &env, Path::new("/first/bin")).unwrap();
    write_all(&fx.layout, &fx.manifest, fx.platform, &env, Path::new("/second/bin")).unwrap();
    let text = std::fs::read_to_string(fx.layout.shim_file("yonder-env")).unwrap();
    assert!(text.contains("/second/bin") && !text.contains("/first/bin"));
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(fx.layout.shim_file("yonder-env")).unwrap().permissions().mode() & 0o111, 0o111);
}
