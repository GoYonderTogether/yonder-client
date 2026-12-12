use super::*;
use crate::env_test_support::temp_layout;

#[test]
fn the_log_is_appended_and_stays_bounded() {
    let layout = temp_layout("log");
    log_line(&layout, "first");
    log_line(&layout, "second");
    let text = std::fs::read_to_string(layout.doctor_log()).unwrap();
    assert!(text.contains("first") && text.contains("second"));
    let big = "x".repeat(300 * 1024);
    log_line(&layout, &big);
    log_line(&layout, "tail marker");
    let text = std::fs::read_to_string(layout.doctor_log()).unwrap();
    assert!(text.len() <= LOG_LIMIT);
    assert!(text.trim_end().ends_with("tail marker"));
}

#[test]
fn an_active_download_reports_downloading_with_progress() {
    let fx = crate::env_test_support::fixture("prog");
    crate::env_paths::progress::set("prog-node", 0.25);
    let reports = quick(&fx.layout, &fx.manifest, fx.platform);
    let node = reports.iter().find(|r| r.name == "prog-node").unwrap();
    assert_eq!(node.status, "downloading");
    assert_eq!(node.progress, Some(0.25));
    crate::env_paths::progress::finish("prog-node");
    assert_eq!(quick(&fx.layout, &fx.manifest, fx.platform).iter().find(|r| r.name == "prog-node").unwrap().status, "missing");
}
