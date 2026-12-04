use super::*;
use crate::env_doctor;
use crate::env_test_support::{fixture, Fixture};

fn names(fx: &Fixture, suffixes: &[&str], name: &str) -> Vec<String> {
    let _ = fx;
    suffixes.iter().map(|s| format!("{name}-{s}")).collect()
}

fn ensure_all(fx: &Fixture) -> Vec<(String, Result<(), String>)> {
    ensure(&fx.layout, &fx.manifest, fx.platform)
}

#[test]
fn ensure_installs_everything_and_records_it() {
    let fx = fixture("inst");
    let results = ensure_all(&fx);
    for (name, result) in &results {
        if name.ends_with("-big") {
            assert!(result.is_err(), "needsHash must refuse");
        } else {
            assert!(result.is_ok(), "{name}: {result:?}");
        }
    }
    let env = EnvJson::read(&fx.layout);
    for name in names(&fx, &["python", "wheels", "node", "pw"], "inst") {
        assert!(env.components.contains_key(&name), "{name}");
    }
    let python = &env.components["inst-python"];
    assert_eq!(python.artifacts[0].sha256.len(), 64);
    // The first source answers 500, so the second one served the file.
    assert!(python.artifacts[0].source.ends_with("/python.tar.gz"));
    assert_eq!(fx.server.hits.lock().unwrap()["/broken"], 5);
    assert!(fx.layout.component_dir("inst-python", "3.0").join("bin/python3").is_file());
    assert!(fx.layout.component_dir("inst-wheels", "1.0").join("site-packages/docx/__init__.py").is_file());
    assert!(fx.layout.root.join("node_modules/pw/package.json").is_file());
    assert!(fx.layout.browsers().join("chromium_x/INSTALLATION_COMPLETE").is_file());
    assert!(fx.layout.shim_file("yonder-env").is_file());
    assert!(fx.layout.shim_file("python3").is_file() && fx.layout.shim_file("python").is_file() && fx.layout.shim_file("node").is_file());
}

#[test]
fn sign_in_defers_large_components_until_requested() {
    let mut fx = fixture("defer");
    fx.manifest.components[3].name = "playwright".into();
    fx.manifest.components[4].name = "libreoffice".into();
    let results = ensure_components(&fx.layout, &fx.manifest, fx.platform, true);
    assert_eq!(results.len(), 3);
    assert!(results.iter().all(|(_, result)| result.is_ok()));
    assert!(!fx.server.hits.lock().unwrap().contains_key("/browser.zip"));
    assert!(!EnvJson::read(&fx.layout).components.contains_key("libreoffice"));

    let results = ensure_all(&fx);
    assert!(results.iter().any(|(name, result)| name == "playwright" && result.is_ok()));
    assert_eq!(fx.server.hits.lock().unwrap()["/browser.zip"], 1);

    fx.manifest.components[3].version = "10".into();
    let results = ensure_components(&fx.layout, &fx.manifest, fx.platform, true);
    assert!(results.iter().any(|(name, result)| name == "playwright" && result.is_ok()));
    assert_eq!(EnvJson::read(&fx.layout).components["playwright"].version, "10");
    assert_eq!(fx.server.hits.lock().unwrap()["/browser.zip"], 1);
}

#[test]
fn cache_cleanup_keeps_referenced_and_recent_archives_and_partial_downloads() {
    use std::fs::FileTimes;
    use std::time::SystemTime;

    let fx = fixture("prune");
    ensure_all(&fx);
    let current_hash = EnvJson::read(&fx.layout).components["prune-node"].artifacts[0].sha256.clone();
    let retained_hash = "a".repeat(64);
    let old_hash = "b".repeat(64);
    let recent_hash = "c".repeat(64);
    let partial = format!("{}.part", "d".repeat(64));
    let mut env = EnvJson::read(&fx.layout);
    env.components.get_mut("prune-node").unwrap().artifacts[0].sha256 = retained_hash.clone();
    env.write(&fx.layout).unwrap();
    let cache = fx.layout.downloads();
    let old_time = SystemTime::now() - Duration::from_secs(31 * 24 * 60 * 60);
    for name in [&current_hash, &retained_hash, &old_hash, &partial] {
        let file = OpenOptions::new().create(true).truncate(false).write(true).open(cache.join(name)).unwrap();
        file.set_times(FileTimes::new().set_modified(old_time)).unwrap();
    }
    fs::write(cache.join(&recent_hash), b"recent").unwrap();

    ensure_all(&fx);
    assert!(!cache.join(old_hash).exists());
    for name in [current_hash, retained_hash, recent_hash, partial] {
        assert!(cache.join(name).is_file());
    }
    assert!(fx.layout.component_dir("prune-node", "1").join("bin/node").is_file());
}

#[test]
fn a_component_with_an_unverified_source_is_refused_before_any_request() {
    let fx = fixture("nohash");
    let big = fx.manifest.component("nohash-big").unwrap();
    let error = install_component(&fx.layout, &fx.manifest, big, fx.platform, false).unwrap_err();
    assert!(error.contains("needsHash") && error.contains("refusing"), "{error}");
    assert!(!fx.server.hits.lock().unwrap().contains_key("/big.zip"));
    assert!(EnvJson::read(&fx.layout).components.is_empty());
    assert!(std::fs::read_to_string(fx.layout.doctor_log()).unwrap().contains("nohash-big"));
}

#[cfg(unix)]
#[test]
fn shims_run_the_real_files_with_the_extended_environment() {
    let fx = fixture("shim");
    ensure_all(&fx);
    let output = std::process::Command::new(fx.layout.shim_file("python3")).args(["-c", "x"]).output().unwrap();
    let text = String::from_utf8(output.stdout).unwrap();
    let site = fx.layout.component_dir("shim-wheels", "1.0").join("site-packages");
    assert!(text.contains(&format!("PP={}", site.display())), "{text}");
    let node = std::process::Command::new(fx.layout.shim_file("node")).arg("-v").output().unwrap();
    assert_eq!(String::from_utf8(node.stdout).unwrap().trim(), "v-test");
}

#[test]
fn doctor_reports_ok_missing_outdated_and_broken() {
    let fx = fixture("doc");
    ensure_all(&fx);
    let report = |fx: &Fixture, name: &str| {
        env_doctor::quick(&fx.layout, &fx.manifest, fx.platform).into_iter().find(|r| r.name == name).unwrap()
    };
    assert_eq!(report(&fx, "doc-node").status, "ok");
    assert_eq!(report(&fx, "doc-big").status, "missing");
    // A file the manifest requires disappears.
    std::fs::remove_file(fx.layout.browsers().join("chromium_x/bin/shell")).unwrap();
    let broken = report(&fx, "doc-pw");
    assert_eq!(broken.status, "broken");
    assert!(broken.detail.unwrap().contains("file missing"));
    // The recorded version differs from the manifest.
    let mut env = EnvJson::read(&fx.layout);
    env.components.get_mut("doc-node").unwrap().version = "0".into();
    env.write(&fx.layout).unwrap();
    assert_eq!(report(&fx, "doc-node").status, "outdated");
}

#[cfg(unix)]
#[test]
fn full_doctor_runs_the_self_test_and_fails_on_a_bad_exit_or_a_hang() {
    let fx = fixture("self");
    ensure_all(&fx);
    let reports = env_doctor::full(&fx.layout, &fx.manifest, fx.platform);
    for name in ["self-python", "self-wheels", "self-node", "self-pw"] {
        let r = reports.iter().find(|r| r.name == name).unwrap();
        assert_eq!(r.status, "ok", "{name}: {:?}", r.detail);
    }
    assert!(!env_doctor::ok(&reports), "the unverified component is missing");
    // A self-test that exits non-zero.
    let text = fx.manifest.component("self-python").unwrap().selftest.argv.join(" ");
    assert_eq!(text, "python3 -c import sys");
    let mut manifest = fx.manifest.clone();
    manifest.components[0].selftest.argv = vec!["python3".into(), "-c".into(), "fail".into()];
    let failed = env_doctor::full(&fx.layout, &manifest, fx.platform);
    let r = failed.iter().find(|r| r.name == "self-python").unwrap();
    assert_eq!(r.status, "broken");
    assert!(r.detail.as_ref().unwrap().contains("exit 3: boom"), "{:?}", r.detail);
    // A self-test that hangs is killed at its timeout.
    manifest.components[0].selftest.argv = vec!["python3".into(), "-c".into(), "sleep".into()];
    manifest.components[0].selftest.timeout_sec = Some(1);
    let started = std::time::Instant::now();
    let hung = env_doctor::full(&fx.layout, &manifest, fx.platform);
    assert!(started.elapsed().as_secs() < 4);
    assert!(hung.iter().find(|r| r.name == "self-python").unwrap().detail.as_ref().unwrap().contains("timed out"));
    assert!(std::fs::read_to_string(fx.layout.doctor_log()).unwrap().contains("doctor linux-x64"));
}

#[test]
fn repair_redownloads_and_replaces_a_damaged_component() {
    let fx = fixture("rep");
    ensure_all(&fx);
    let dir = fx.layout.component_dir("rep-node", "1");
    std::fs::remove_dir_all(dir.join("bin")).unwrap();
    assert_eq!(env_doctor::quick(&fx.layout, &fx.manifest, fx.platform).iter().find(|r| r.name == "rep-node").unwrap().status, "broken");
    let before = fx.server.hits.lock().unwrap()["/node.tar.gz"];
    let results = repair(&fx.layout, &fx.manifest, fx.platform, "rep-node");
    assert!(results[0].1.is_ok(), "{results:?}");
    assert!(dir.join("bin/node").is_file());
    assert_eq!(fx.server.hits.lock().unwrap()["/node.tar.gz"], before + 1, "repair must fetch again, not reuse the cache");
    assert!(repair(&fx.layout, &fx.manifest, fx.platform, "nope")[0].1.is_err());
}

#[test]
fn a_failed_install_leaves_nothing_behind_and_logs_the_reason() {
    let mut fx = fixture("fail");
    // Point the python source at a body whose hash differs from the manifest.
    for entry in fx.manifest.components[0].platforms.get_mut("linux-x64").unwrap().artifacts.iter_mut() {
        for source in entry.sources.iter_mut() {
            source.sha256 = Some("0".repeat(64));
        }
    }
    let component = fx.manifest.components[0].clone();
    let error = install_component(&fx.layout, &fx.manifest, &component, fx.platform, false).unwrap_err();
    assert!(error.contains("every source failed"), "{error}");
    let parent = fx.layout.components().join("fail-python");
    let left: Vec<_> = std::fs::read_dir(&parent).map(|r| r.flatten().collect()).unwrap_or_default();
    assert!(left.is_empty(), "{left:?}");
    assert!(EnvJson::read(&fx.layout).components.is_empty());
    assert!(std::fs::read_to_string(fx.layout.doctor_log()).unwrap().contains("FAILED"));
}

#[test]
fn a_new_version_replaces_the_old_directory() {
    let mut fx = fixture("ver");
    ensure_all(&fx);
    let old = fx.layout.component_dir("ver-node", "1");
    assert!(old.is_dir());
    let component = &mut fx.manifest.components[2];
    component.version = "2".into();
    let component = component.clone();
    install_component(&fx.layout, &fx.manifest, &component, fx.platform, false).unwrap();
    assert!(!old.exists());
    assert!(fx.layout.component_dir("ver-node", "2").join("bin/node").is_file());
    assert_eq!(EnvJson::read(&fx.layout).components["ver-node"].version, "2");
}
