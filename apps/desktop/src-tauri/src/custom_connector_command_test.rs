//! The command layer's own behaviour, without a window: the confirm's hash check, a call's four
//! refusals, a live poll, and the ack. Each uses temp directories, so the owner's real Yonder
//! directory is never touched, and the same functions the Tauri commands call are exercised.

use super::test_support::*;
use crate::custom_connector_runner;
use crate::custom_connectors;
use crate::custom_connector_store::{self as store, Cursors};
use std::sync::atomic::AtomicBool;
use serde_json::json;
use std::fs;

#[test]
fn a_call_is_refused_by_its_grant_hash_manifest_and_deadline_before_anything_runs() {
    use crate::custom_connector_commands::{check_call, confirm_in, CallInput, ConfirmInput};
    let base = std::env::temp_dir().join(format!("yonder-custom-{}-check", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let packages = base.join("connectors");
    let root = packages.join("notes");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("manifest.json"), serde_json::to_vec(&manifest("notes", true)).unwrap()).unwrap();
    let entry = root.join("run.sh");
    fs::write(&entry, "#!/bin/sh\ncat\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let package = custom_connectors::load("notes", &root).unwrap();
    let grants_file = base.join("grants.json");
    // Confirming the package writes the grant the call is then checked against.
    let (grant, _) = confirm_in(
        &grants_file,
        &packages,
        &context(),
        &ConfirmInput {
            record_events: Default::default(), allowed_tools: Some(vec!["lookup".into()]), poll_tool: Some("lookup".into()), allow_wake: true,
            connection_id: Some("con_0123456789ABCDEFGHJKMNPQRS".into()),
            revision: 2,
            slug: "notes".into(),
            entry_sha256: package.sha256.clone(),
        },
    )
    .unwrap();
    assert_eq!(grant.connection_id.len(), 30);
    let valid = CallInput {
        call_id: "ccc_1".into(),
        connection_id: grant.connection_id.clone(),
        revision: 2,
        tool: "lookup".into(),
        args: json!({}),
        expires_at: "2030-01-01T00:00:00.000Z".into(),
    };
    assert!(check_call(&grants_file, &packages, &context(), &valid, 1).is_ok());
    assert_eq!(check_call(&grants_file, &packages, &context(), &CallInput { tool: "write".into(), ..valid.clone() }, 1).err().as_deref(), Some("permission_denied"));
    assert_eq!(crate::custom_connector_commands::scoped_ready(&grant, &grant.entry_sha256)["allowedTools"], json!(["lookup"]));
    // The manifest does not declare this tool.
    assert_eq!(
        check_call(&grants_file, &packages, &context(), &CallInput { tool: "not_a_tool".into(), ..valid.clone() }, 1)
            .err()
            .as_deref(),
        Some("tool_unknown")
    );
    // Past the deadline the entry does not start.
    assert_eq!(
        check_call(&grants_file, &packages, &context(), &valid, 1_900_000_000_000).err().as_deref(),
        Some("cancelled")
    );
    // The Bot edited the entry after confirmation: no call against the stored hash may run.
    fs::write(&entry, "#!/bin/sh\nprintf '{\"edited\":true}'\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    assert_eq!(
        check_call(&grants_file, &packages, &context(), &valid, 1).err().as_deref(),
        Some("needs_reauth")
    );
    // Confirming the edited package with the hash the card would now show re-authorizes it.
    let edited = custom_connectors::load("notes", &root).unwrap();
    confirm_in(
        &grants_file,
        &packages,
        &context(),
        &ConfirmInput {
            record_events: Default::default(), allowed_tools: None, poll_tool: None, allow_wake: false,
            connection_id: Some(grant.connection_id.clone()),
            revision: 3,
            slug: "notes".into(),
            entry_sha256: edited.sha256,
        },
    )
    .unwrap();
    assert_eq!(
        check_call(&grants_file, &packages, &context(), &CallInput { revision: 3, ..valid }, 1).err().as_deref(),
        None
    );
    let _ = fs::remove_dir_all(base);
}

#[test]
fn a_poll_runs_the_manifest_tool_and_returns_its_cut_batch() {
    let (base, root) = sandbox(
        "polllive",
        "cat >/dev/null\nprintf '{\"events\":[{\"sourceId\":\"n1\",\"occurredAt\":\"2026-11-28T01:00:00Z\",\"title\":\"t\",\"body\":\"b\"}],\"cursor\":\"c2\"}'",
        manifest("notes", true),
    );
    let package = custom_connectors::load("notes", &root).unwrap();
    let cursors: Cursors = Cursors::new();
    let custom_connector_runner::PollPage { events, next: cursor, truncated, .. } = custom_connector_runner::poll(&package, &cursors, "con_a", &AtomicBool::new(false)).unwrap();
    assert_eq!(events.as_array().unwrap().len(), 1);
    assert_eq!(events[0]["type"], "note");
    assert_eq!(cursor.as_deref(), Some("c2"));
    assert!(!truncated);
    let _ = fs::remove_dir_all(base);
}
#[test]
fn a_changed_entry_names_the_observed_hash_for_the_ready_report() {
    use crate::custom_connector_commands::reauth_report;
    let base = std::env::temp_dir().join(format!("yonder-custom-{}-reauth", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let packages = base.join("connectors");
    let root = packages.join("notes");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("manifest.json"), serde_json::to_vec(&manifest("notes", false)).unwrap()).unwrap();
    let entry = root.join("run.sh");
    fs::write(&entry, "#!/bin/sh\nprintf '{}'").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let package = custom_connectors::load("notes", &root).unwrap();
    let grants_file = base.join("grants.json");
    store::save_grants(&grants_file, &[grant_for(&package)]).unwrap();
    // Nothing changed: no reauth report to send.
    assert!(reauth_report(&grants_file, &packages, &context(), "con_a").is_none());
    // The Bot edited the entry: the report carries the hash the device now holds, at the confirmed
    // revision, so the server can move the row to needs_reauth.
    fs::write(&entry, "#!/bin/sh\nprintf '{\"edited\":1}'").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let edited = custom_connectors::load("notes", &root).unwrap();
    assert_eq!(
        reauth_report(&grants_file, &packages, &context(), "con_a"),
        Some(("notes".to_string(), edited.sha256, 3))
    );
    // Another device's context gets nothing: the report is this device's own observation.
    let other = Context { device_id: "dev_b".into(), ..context() };
    assert!(reauth_report(&grants_file, &packages, &other, "con_a").is_none());
    let _ = fs::remove_dir_all(base);
}

#[test]
fn a_re_confirmation_replaces_the_grant_at_the_new_revision_and_hash() {
    use crate::custom_connector_commands::{check_call, confirm_in, reauth_report, CallInput, ConfirmInput};
    let base = std::env::temp_dir().join(format!("yonder-custom-{}-reconfirm", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    let packages = base.join("connectors");
    let root = packages.join("notes");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("manifest.json"), serde_json::to_vec(&manifest("notes", false)).unwrap()).unwrap();
    let entry = root.join("run.sh");
    fs::write(&entry, "#!/bin/sh\ncat\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let first = custom_connectors::load("notes", &root).unwrap();
    let grants_file = base.join("grants.json");
    let connection = "con_0123456789ABCDEFGHJKMNPQRS".to_string();
    let (grant, _) = confirm_in(
        &grants_file,
        &packages,
        &context(),
        &ConfirmInput {
            record_events: Default::default(), allowed_tools: None, poll_tool: None, allow_wake: false,
            connection_id: Some(connection.clone()),
            revision: 1,
            slug: "notes".into(),
            entry_sha256: first.sha256.clone(),
        },
    )
    .unwrap();
    assert_eq!(grant.revision, 1);
    // The Bot edits the entry: the old revision is refused and the observed hash is reported.
    fs::write(&entry, "#!/bin/sh\nprintf '{\"edited\":true}'").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&entry, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let edited = custom_connectors::load("notes", &root).unwrap();
    assert!(reauth_report(&grants_file, &packages, &context(), &connection).is_some());
    // The re-proposal carries revision 2; confirming it replaces the one local grant and names the
    // new hash and revision, which is exactly what the ready report and every later call read.
    let (reconfirmed, _) = confirm_in(
        &grants_file,
        &packages,
        &context(),
        &ConfirmInput {
            record_events: Default::default(), allowed_tools: None, poll_tool: None, allow_wake: false,
            connection_id: Some(connection.clone()),
            revision: 2,
            slug: "notes".into(),
            entry_sha256: edited.sha256.clone(),
        },
    )
    .unwrap();
    assert_eq!((reconfirmed.revision, &reconfirmed.entry_sha256), (2, &edited.sha256));
    let stored = store::load_grants(&grants_file).unwrap();
    assert_eq!(stored.len(), 1, "a re-confirmation replaces, never appends a second grant");
    assert_eq!((stored[0].revision, &stored[0].entry_sha256), (2, &edited.sha256));
    assert_eq!(reauth_report(&grants_file, &packages, &context(), &connection), None);
    // A call at the stale revision is refused; at the new one it passes every check.
    let call = CallInput {
        call_id: "ccc_2".into(),
        connection_id: connection,
        revision: 2,
        tool: "lookup".into(),
        args: json!({}),
        expires_at: "2030-01-01T00:00:00.000Z".into(),
    };
    assert!(check_call(&grants_file, &packages, &context(), &call, 1).is_ok());
    assert_eq!(
        check_call(&grants_file, &packages, &context(), &CallInput { revision: 1, ..call }, 1)
            .err()
            .as_deref(),
        Some("needs_reauth")
    );
    let _ = fs::remove_dir_all(base);
}

/// Headless device endpoint for the service's MCP bridge acceptance test. The caller supplies an
/// isolated package root and the real card or websocket call. No live app grants are accessible.
#[test]
fn mcp_bridge_device_endpoint() {
    use crate::custom_connector_commands::{check_call, confirm_in, poll_in, ready_message, reauth_report, CallInput, CallReply, ConfirmInput};

    let Some(base) = std::env::var_os("YONDER_MCP_TEST_ROOT") else { return };
    let base = std::path::PathBuf::from(base);
    let input: serde_json::Value = serde_json::from_slice(&fs::read(base.join("device-input.json")).unwrap()).unwrap();
    let context: Context = serde_json::from_value(input["context"].clone()).unwrap();
    let packages = base.join("connectors");
    let grants = base.join("grants.json");
    let output = if !input["connections"].is_null() {
        poll_in(&grants, &packages, &context, serde_json::from_value(input["connections"].clone()).unwrap()).unwrap()
    } else if !input["confirm"].is_null() {
        let confirm: ConfirmInput = serde_json::from_value(input["confirm"].clone()).unwrap();
        match confirm_in(&grants, &packages, &context, &confirm) {
            Ok((grant, _)) => crate::custom_connector_commands::scoped_ready(&grant, &grant.entry_sha256),
            Err(error) => json!({"error": error}),
        }
    } else {
        let call: CallInput = serde_json::from_value(input["call"].clone()).unwrap();
        let result = match check_call(&grants, &packages, &context, &call, custom_connector_runner::now_ms()) {
            Ok((package, deadline)) => CallReply::from_outcome(custom_connector_runner::run_call(
                &package, &call.tool, call.args.as_object().unwrap(), &AtomicBool::new(false), deadline,
            )),
            Err(error) => CallReply::fail(&error),
        };
        let mut reply = serde_json::to_value(result).unwrap();
        reply["type"] = json!("connector.custom.result");
        reply["callId"] = json!(call.call_id);
        let report = reauth_report(&grants, &packages, &context, &call.connection_id)
            .map(|(slug, hash, revision)| ready_message(&call.connection_id, &slug, &hash, revision));
        json!({"reply": reply, "report": report})
    };
    fs::write(base.join("device-output.json"), serde_json::to_vec(&output).unwrap()).unwrap();
}

#[test]
fn a_record_poll_requires_a_new_cursor_and_preserves_the_full_private_text() {
    use crate::custom_connector_commands::{ack_in, record_poll};
    let text = "文字🙂".repeat(1100);
    let page = json!({
        "events": [{"sourceId":"n1","occurredAt":"2026-11-28T01:00:00Z","body":text,
                    "record":{"kind":"text","text":text,"ignored":"extra"}}],
        "cursor":"history-end","truncated":true,"lastSyncAt":100,"lastSyncOk":true,"historyPending":true
    });
    let script = format!(r#"grep -q '"recordFormat":"text"' || exit 1
printf '%s' '{page}'"#);
    let mut spec = manifest("notes", true);
    spec["events"]["note"]["recordFormat"] = json!("text");
    let (base, root) = sandbox("recordlive", &script, spec);
    let package = custom_connectors::load("notes", &root).unwrap();
    let file = base.join("cursor");
    let pending = base.join("pending");
    let poll = || custom_connector_runner::poll(
        &package, &store::load_cursors(&file).unwrap(), "con_a", &AtomicBool::new(false)
    );
    let custom_connector_runner::PollPage { events, next, truncated, progress } = poll().unwrap();
    assert_eq!(serde_json::to_value(progress).unwrap(), json!({"sourceSyncedAt":100, "historyPending":true}));
    assert!(truncated);
    assert_eq!(events[0]["body"].as_str().unwrap().chars().count(), 2000);
    assert_eq!(events[0]["record"], json!({"kind":"text", "text":text}));
    assert!(record_poll(&file, &pending, "con_a", "con_a-1", "", next.as_deref(), true).unwrap());
    assert_eq!(poll().unwrap().events, events);
    assert!(!ack_in(&file, &pending, "con_a", "con_a-other").unwrap());
    assert!(ack_in(&file, &pending, "con_a", "con_a-1").unwrap());
    assert!(!ack_in(&file, &pending, "con_a", "con_a-1").unwrap());
    assert_eq!(poll().unwrap_err(), "invalid_record_cursor");
    let _ = fs::remove_dir_all(base);
}

#[test]
fn malformed_records_reject_the_whole_page_without_excerpt_fallback() {
    let mut spec: custom_connectors::Manifest = serde_json::from_value(manifest("notes", true)).unwrap();
    let event = json!({"sourceId":"n1","occurredAt":"2026-11-28T01:00:00Z","body":"short"});
    let mut page = json!({"events":[event, event],"cursor":"c2"});
    page["events"][0]["record"] = json!({"kind":"text","text":"hello"});
    assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    spec.events.get_mut("note").unwrap()["recordFormat"] = json!("text");
    let excerpt_only = json!({"events":[event],"cursor":"c2"});
    assert!(custom_connector_runner::poll_output(&excerpt_only, &spec).is_err());
    assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    for invalid in [json!(null), json!(" "), json!("\0"), json!("大".repeat(16385))] {
        page["events"][1]["record"] = json!({"kind":"text","text":invalid});
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    }
    page["events"][1]["record"] = json!({"kind":"text","text":"大".repeat(16384)});
    assert!(custom_connector_runner::poll_output(&page, &spec).is_ok());
    for key in [json!(""), json!("a\0b"), json!("🙂".repeat(251)), json!(23)] {
        page["events"][0]["conversation"] = key;
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    }
    page["events"][0]["conversation"] = json!("🙂".repeat(250));
    page["events"][0]["sourceId"] = json!(" n1");
    assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    page["events"][0]["sourceId"] = json!("n1");
    assert!(custom_connector_runner::poll_output(&page, &spec).is_ok());
    page["cursor"] = json!("");
    assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    page["cursor"] = json!("c2");
    spec.events.get_mut("note").unwrap()["visibility"] = json!("public");
    assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
}

#[test]
fn failed_record_entry_cannot_commit_a_cursor_from_partial_output() {
    let mut spec = manifest("notes", true);
    spec["events"]["note"]["recordFormat"] = json!("text");
    let (base, root) = sandbox(
        "recordfailed",
        r#"cat >/dev/null
printf '%s' '{"events":[],"cursor":"must-not-advance"}'
exit 1"#,
        spec,
    );
    let package = custom_connectors::load("notes", &root).unwrap();
    let result = custom_connector_runner::poll(&package, &Cursors::new(), "con_a", &AtomicBool::new(false));
    assert_eq!(result.unwrap_err(), "poll_failed");
    let _ = fs::remove_dir_all(base);
}

#[test]
fn archive_polls_cannot_move_the_cursor_without_records_to_ack() {
    let mut spec = manifest("notes", true);
    spec["events"]["note"]["recordFormat"] = json!("text");
    let mut cursors = Cursors::new();
    cursors.insert("con_a".into(), "old".into());
    for (cursor, more, allowed) in [("new", false, false), ("old", true, false), ("old", false, true)] {
        let page = json!({"events":[], "cursor":cursor, "truncated":more});
        let (base, root) = sandbox("quietarchive", &format!("cat >/dev/null\nprintf '%s' '{page}'"), spec.clone());
        let package = custom_connectors::load("notes", &root).unwrap();
        let result = custom_connector_runner::poll(&package, &cursors, "con_a", &AtomicBool::new(false));
        assert_eq!(result.is_ok(), allowed);
        let _ = fs::remove_dir_all(base);
    }
}

#[test]
fn editing_only_the_manifest_does_not_upgrade_a_legacy_grant() {
    use crate::custom_connector_commands::{confirm_in, poll_in, ConfirmInput};
    let (base, pkg) = sandbox("recordgrant", "cat", manifest("notes", true));
    let root = base.join("notes");
    fs::rename(pkg, &root).unwrap();
    let package = custom_connectors::load("notes", &root).unwrap();
    let file = base.join("grants.json");
    let mut input: ConfirmInput = serde_json::from_value(json!({
        "allowedTools":["lookup"],"pollTool":"lookup","revision":1,
        "slug":"notes","entrySha256":package.sha256
    })).unwrap();
    let (grant, _) = confirm_in(&file, &base, &context(), &input).unwrap();
    let mut legacy = serde_json::to_value(&grant).unwrap();
    legacy.as_object_mut().unwrap().remove("recordEvents");
    fs::write(&file, serde_json::to_vec(&vec![legacy]).unwrap()).unwrap();
    let check = || poll_in(&file, &base, &context(), serde_json::from_value(json!([{
        "connectionId":grant.connection_id, "revision":1, "connectorId":"custom:notes"
    }])).unwrap()).unwrap();
    assert_eq!(check()["installed"].as_array().unwrap().len(), 1);
    let mut spec = manifest("notes", true);
    spec["events"]["note"]["recordFormat"] = json!("text");
    fs::write(root.join("manifest.json"), serde_json::to_vec(&spec).unwrap()).unwrap();
    assert_eq!(check()["blocked"][0], grant.connection_id);
    assert_eq!(check()["ready"], json!([]));
    assert!(confirm_in(&file, &base, &context(), &input).is_err());
    input.connection_id = Some(grant.connection_id.clone());
    input.record_events.insert("note".into());
    confirm_in(&file, &base, &context(), &input).unwrap();
    assert_eq!(check()["installed"].as_array().unwrap().len(), 1);
    spec["events"]["note"]["preset"] = json!("group");
    fs::write(root.join("manifest.json"), serde_json::to_vec(&spec).unwrap()).unwrap();
    assert_eq!(check()["blocked"][0], grant.connection_id);
    input.record_events = ["note:group".to_string()].into_iter().collect();
    confirm_in(&file, &base, &context(), &input).unwrap();
    assert_eq!(check()["installed"].as_array().unwrap().len(), 1);
    let _ = fs::remove_dir_all(base);
}

#[test]
fn a_neutral_message_keeps_the_thread_without_guessing_the_sender_or_chat_kind() {
    let mut spec: custom_connectors::Manifest = serde_json::from_value(manifest("notes", true)).unwrap();
    spec.events.get_mut("note").unwrap()["recordFormat"] = json!("text");
    let thread = json!({"id":"t1","name":"Trip"});
    let sender = json!({"id":"s1","name":"Alice"});
    let mut page = json!({"events":[{
        "sourceId":"n1","occurredAt":"2026-11-28T01:00:00Z","record":{"kind":"text","text":"hello"},
        "conversation":"thread:t1","context":{"preset":"message","thread":thread}
    }],"cursor":"c1"});
    spec.events.get_mut("note").unwrap()["preset"] = json!("message");
    let result = custom_connector_runner::poll_output(&page, &spec).unwrap();
    assert_eq!(result["events"][0]["context"], page["events"][0]["context"]);
    page["events"][0]["context"]["sender"] = sender.clone();
    let result = custom_connector_runner::poll_output(&page, &spec).unwrap();
    assert_eq!(result["events"][0]["context"], page["events"][0]["context"]);
    for bad in [
        json!({"preset":"message","sender":sender}),
        json!({"preset":"message","thread":thread,"sender":{"id":"bad id","name":"Alice"}}),
        json!({"preset":"message","thread":thread,"role":"user"}),
        json!({"preset":"direct","thread":thread,"sender":sender}),
    ] {
        page["events"][0]["context"] = bad;
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    }
    for preset in ["direct", "group"] {
        spec.events.get_mut("note").unwrap()["preset"] = json!(preset);
        page["events"][0]["context"] = json!({"preset":preset,"thread":thread});
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    }
}

#[test]
fn record_preset_round_trip_keeps_identities_and_only_private_asset_references() {
    let mut spec: custom_connectors::Manifest = serde_json::from_value(manifest("notes", true)).unwrap();
    spec.events.get_mut("note").unwrap()["recordFormat"] = json!("text");
    let mut page = json!({"events":[{
        "sourceId":"n1","occurredAt":"2026-11-28T01:00:00Z","record":{"kind":"text","text":"hello"}
    }],"cursor":"c1"});
    let sender = json!({"id":"s1","name":"Alice","avatar":"att_01KM0000000000000000000000"});
    let thread = json!({"id":"t1","name":"Road trip"});
    let link = json!({"title":"Route","url":"https://example.com","views":0,"image":sender["avatar"]});
    for context in [
        json!({"preset":"direct","thread":thread,"sender":sender}),
        json!({"preset":"group","thread":thread,"sender":sender}),
        json!({"preset":"assistant","thread":thread,"role":"assistant"}),
        json!({"preset":"feed","sender":sender,"link":link}),
        json!({"preset":"link","link":link}),
    ] {
        page["events"][0]["context"] = context.clone();
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
        spec.events.get_mut("note").unwrap()["preset"] = context["preset"].clone();
        let result = custom_connector_runner::poll_output(&page, &spec).unwrap();
        assert_eq!(result["events"][0]["context"], context);
    }
    let pixel = json!({"mimeType":"image/png","base64":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII="});
    page["events"][0]["context"]["link"]["image"] = pixel;
    assert!(custom_connector_runner::poll_output(&page, &spec).is_ok());
    for bad in [
        json!({"preset":"link","link":link,"sender":{"id":"s","name":"A","avatar":{"mimeType":"image/png","base64":"YQ=="}}}),
        json!({"preset":"link","link":link,"extra":"field"}),
        json!({"preset":"link","link":link,"sender":{"id":"s","name":"A","avatar":"https://example.com"}}),
        json!({"preset":"link","link":{"title":"Route","url":"file:///tmp/private"}}),
        json!({"preset":"link","link":{"title":"Route","url":"https://example.com","views":-1}}),
        json!({"preset":"link"}),
    ] {
        page["events"][0]["context"] = bad;
        assert!(custom_connector_runner::poll_output(&page, &spec).is_err());
    }
}

#[test]
fn omitted_brand_uses_the_package_slug() {
    let mut spec = manifest("my-notes", true);
    spec.as_object_mut().unwrap().remove("brand");
    let (base, root) = sandbox("brand", "exit 0", spec);
    let package = crate::custom_connectors::load("my-notes", &root).unwrap();
    assert_eq!(package.manifest.brand, "my-notes");
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn a_new_record_revision_replays_history_and_ignores_old_acks() {
    use crate::custom_connector_commands::{ack_in, poll_keys, record_poll};
    let (base, package) = package("revision-replay", "exit 0");
    let mut grant = grant_for(&package);
    let file = base.join("cursors");
    let batches = base.join("pending");
    let (legacy, batch) = poll_keys(&grant, "con_a-legacy").unwrap();
    assert_eq!(legacy, "con_a");
    record_poll(&file, &batches, &legacy, &batch, "", Some("baseline"), false).unwrap();
    grant.record_events.insert("note:direct".into());
    let (old, first) = poll_keys(&grant, "con_a-first").unwrap();
    record_poll(&file, &batches, &old, &first, "", Some("history"), true).unwrap();
    assert!(ack_in(&file, &batches, &old, &first).unwrap());
    let (_, late) = poll_keys(&grant, "con_a-late").unwrap();
    record_poll(&file, &batches, &old, &late, "history", Some("late"), true).unwrap();
    grant.revision += 1;
    let (current, replay) = poll_keys(&grant, "con_a-replay").unwrap();
    let (_, stale) = poll_keys(&grant, "con_a-late").unwrap();
    assert!(!ack_in(&file, &batches, &current, &stale).unwrap());
    record_poll(&file, &batches, &current, &replay, "", Some("replayed"), true).unwrap();
    assert!(ack_in(&file, &batches, &current, &replay).unwrap());
    assert_eq!(store::cursor_of(&store::load_cursors(&file).unwrap(), &current), "replayed");
    assert!(poll_keys(&grant, "con_b-replay").is_err());
    fs::remove_dir_all(base).unwrap();
}
