use super::*;
use crate::env_test_support::fixture;

fn go(fx: &crate::env_test_support::Fixture, args: &[&str]) -> (i32, String, String) {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let code = run(&args, &fx.layout, &fx.manifest, Some(fx.platform), &mut out, &mut err);
    (code, String::from_utf8(out).unwrap(), String::from_utf8(err).unwrap())
}

#[test]
fn only_the_env_subcommand_is_taken_over() {
    assert_eq!(dispatch(["--flag"].map(OsString::from).into_iter()), None);
    assert_eq!(dispatch(std::iter::empty()), None);
}

#[test]
fn usage_errors_exit_two() {
    let fx = fixture("cliusage");
    assert_eq!(go(&fx, &[]).0, 2);
    assert_eq!(go(&fx, &["frobnicate"]).0, 2);
    assert_eq!(go(&fx, &["repair"]).0, 2);
}

#[test]
fn paths_prints_runtime_bin_and_tasks() {
    let fx = fixture("clipaths");
    let (code, out, _) = go(&fx, &["paths", "--json"]);
    assert_eq!(code, 0);
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(value["runtime"], fx.layout.root.to_string_lossy().as_ref());
    assert_eq!(value["bin"], fx.layout.bin().to_string_lossy().as_ref());
    assert!(value["tasks"].as_str().unwrap().ends_with("Yonder"));
    assert!(go(&fx, &["paths"]).1.starts_with("runtime: "));
}

#[test]
fn doctor_json_has_the_agreed_shape_and_exit_code() {
    let fx = fixture("clidoc");
    let (code, out, _) = go(&fx, &["doctor", "--json"]);
    assert_eq!(code, 1, "nothing is installed yet");
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(value["ok"], false);
    let first = &value["components"][0];
    assert_eq!(first["name"], "clidoc-python");
    assert_eq!(first["status"], "missing");
    assert!(first.get("progress").is_none());
    assert_eq!(go(&fx, &["list"]).0, 0, "list always exits 0");
}

#[cfg(unix)]
#[test]
fn repair_installs_then_doctor_passes_for_that_component() {
    let fx = fixture("clirep");
    let (code, out, err) = go(&fx, &["repair", "clirep-node", "--json"]);
    assert_eq!(code, 0, "{err}");
    assert_eq!(serde_json::from_str::<serde_json::Value>(&out).unwrap()["components"][0]["status"], "ok");
    let (code, _, err) = go(&fx, &["repair", "clirep-big"]);
    assert_eq!(code, 1);
    assert!(err.contains("refusing to install"), "{err}");
    assert_eq!(go(&fx, &["repair", "nope"]).0, 1);
}

#[cfg(unix)]
#[test]
fn repair_installs_a_component_deferred_at_sign_in() {
    let mut fx = fixture("clidefer");
    fx.manifest.components[3].name = "libreoffice".into();
    fx.manifest.components.pop(); // Remove the fixture's deliberately unverified download.
    let results = env_install::ensure_components(&fx.layout, &fx.manifest, fx.platform, true);
    assert!(results.iter().all(|(_, result)| result.is_ok()));
    assert!(!fx.server.hits.lock().unwrap().contains_key("/browser.zip"));
    assert_eq!(go(&fx, &["doctor"]).0, 1);

    let (code, _, err) = go(&fx, &["repair", "libreoffice"]);
    assert_eq!(code, 0, "{err}");
    assert_eq!(fx.server.hits.lock().unwrap()["/browser.zip"], 1);
    assert_eq!(go(&fx, &["doctor"]).0, 0);
}

#[test]
fn an_unsupported_platform_fails_cleanly() {
    let fx = fixture("cliunsup");
    let mut out = Vec::new();
    let mut err = Vec::new();
    let code = run(&["doctor".to_string(), "--json".to_string()], &fx.layout, &fx.manifest, None, &mut out, &mut err);
    assert_eq!(code, 1);
    assert!(String::from_utf8(out).unwrap().contains("\"ok\":false"));
}

#[cfg(unix)]
#[test]
fn ensure_installs_what_is_missing_and_keeps_what_is_there() {
    let fx = fixture("cliens");
    let (code, out, err) = go(&fx, &["ensure", "--json"]);
    assert_eq!(code, 1, "the unverified component stays missing: {err}");
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    let status = |name: &str| value["components"].as_array().unwrap().iter().find(|c| c["name"] == name).unwrap()["status"].clone();
    assert_eq!(status("cliens-node"), "ok");
    assert_eq!(status("cliens-big"), "missing");
    let hits = fx.server.hits.lock().unwrap()["/node.tar.gz"];
    drop(fx.server.hits.lock());
    go(&fx, &["ensure"]);
    assert_eq!(fx.server.hits.lock().unwrap()["/node.tar.gz"], hits, "a second ensure downloads nothing");
}
