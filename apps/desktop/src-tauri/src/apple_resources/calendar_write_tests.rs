use super::*;
use serde_json::{json, Value};
use NativeFailure::*;

fn fixture(update: bool) -> Value {
    let mut command = json!({"operation":"apple_calendar_create","requestId":"req1","calendarId":"cal1",
        "title":"隔离测试","startsAt":"2027-01-02T02:00:00.000Z","endsAt":"2027-01-02T03:00:00.000Z","timeZone":"Asia/Shanghai"});
    if update {
        command["operation"] = json!("apple_calendar_update");
        command["requestId"] = json!("req2");
        command["eventId"] = json!("evt1");
        command["expectedRevision"] = json!("v1");
    }
    let mut receipt = command.clone();
    receipt["kind"] = command["operation"].clone();
    receipt.as_object_mut().unwrap().remove("operation");
    receipt.as_object_mut().unwrap().remove("expectedRevision");
    receipt["eventId"] = json!("evt1");
    receipt["revision"] = json!(if update { "v2" } else { "v1" });
    json!({"wire":{"accountId":"a","deviceId":"d","connectionId":"w","revision":2,"expiresAt":1000,"command":command},"receipt":receipt})
}

// Only tests synthesize an explicit device confirmation and matching isolated grant.
fn confirmed(w: &Value) -> Device<'_> {
    let account_id = w["accountId"].as_str().unwrap();
    let device_id = w["deviceId"].as_str().unwrap();
    let mut device = Device {
        enabled: true,
        version: Some(1),
        account_id,
        device_id,
        grant: Some(Grant {
            connector_id: "apple-calendar-write",
            account_id,
            device_id,
            connection_id: w["connectionId"].as_str().unwrap(),
            revision: w["revision"].as_u64().unwrap(),
            isolated_calendar: w["command"]["calendarId"].as_str().unwrap(),
            created_event: w["command"]["eventId"].as_str().map(str::to_owned),
        }),
        ..Device::default()
    };
    let _ = device.confirm_reviewed(&w.to_string());
    device
}

fn zone(s: &str) -> bool {
    matches!(
        s,
        "Asia/Shanghai" | "UTC" | "America/New_York" | "Europe/London"
    )
}

fn blocked(device: &mut Device<'_>, w: &Value) {
    assert_eq!(
        dispatch(device, &w.to_string(), 999, zone, |_| panic!(
            "unexpected native call"
        )),
        Err(Rejected)
    );
}

fn round_trip(pair: Value) {
    let w = &pair["wire"];
    let mut device = confirmed(w);
    let outcome = dispatch(&mut device, &w.to_string(), 1, zone, |input| {
        assert_eq!(serde_json::from_str::<Value>(input).unwrap(), w["command"]);
        Ok(pair["receipt"].to_string())
    });
    assert_eq!(outcome, Ok(pair["receipt"].to_string()));
    blocked(&mut device, w);
}

#[test]
fn create_update_and_optional_shared_fixture() {
    round_trip(fixture(false));
    round_trip(fixture(true));
    if let Some(path) = std::env::var_os("CALENDAR_WRITE_FIXTURE") {
        round_trip(serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap());
    }
}

#[test]
fn rejects_disabled_old_device_read_only_revoked_expired_and_wrong_target() {
    let w = &fixture(true)["wire"];
    blocked(&mut Device::default(), w);
    let checks: [fn(&mut Device); 13] = [
        |d| d.enabled = false,
        |d| d.version = None,
        |d| d.version = Some(0),
        |d| d.grant = None,
        |d| d.grant.as_mut().unwrap().connector_id = "apple-calendar",
        |d| d.account_id = "other",
        |d| d.device_id = "other",
        |d| d.confirmed = None,
        |d| d.grant.as_mut().unwrap().connection_id = "other",
        |d| d.grant.as_mut().unwrap().revision = 3,
        |d| d.grant.as_mut().unwrap().isolated_calendar = "other",
        |d| d.grant.as_mut().unwrap().created_event = None,
        |d| d.grant.as_mut().unwrap().account_id = "other",
    ];
    for change in checks {
        let mut device = confirmed(w);
        change(&mut device);
        blocked(&mut device, w);
    }
    assert_eq!(
        dispatch(&mut confirmed(w), &w.to_string(), 1000, zone, |_| panic!()),
        Err(Rejected)
    );
    let mut altered = w.clone();
    altered["command"]["title"] = json!("changed");
    blocked(&mut confirmed(w), &altered);
}

#[test]
fn rejects_invalid_commands_before_native() {
    for (key, value) in [
        ("operation", json!("apple_calendar_delete")),
        ("invitees", json!([])),
        ("eventId", Value::Null),
        ("title", json!(" ")),
        ("title", json!("a\nb")),
        ("title", json!("🗓".repeat(513))),
        ("calendarId", json!("x".repeat(1025))),
        ("timeZone", json!("Unknown/Zone")),
        ("startsAt", json!("2026-02-29T02:00:00.000Z")),
        ("startsAt", json!("2027-01-02T02:00:00Z")),
        ("startsAt", json!("2027-01-02T03:00:00.000Z")),
        ("endsAt", json!("2027-01-02T24:00:00.000Z")),
    ] {
        let mut w = fixture(false)["wire"].clone();
        w["command"][key] = value;
        blocked(&mut confirmed(&w), &w);
    }
    let mut w = fixture(true)["wire"].clone();
    w["command"]["recurrence"] = json!("daily");
    blocked(&mut confirmed(&w), &w);
    w["command"].as_object_mut().unwrap().remove("recurrence");
    w["command"]
        .as_object_mut()
        .unwrap()
        .remove("expectedRevision");
    blocked(&mut confirmed(&w), &w);
}

#[test]
fn ambiguous_native_result_never_replays() {
    let pair = fixture(true);
    let w = &pair["wire"];
    for (key, value) in [
        ("eventId", "other"),
        ("revision", "v1"),
        ("title", "other"),
        ("kind", "apple_calendar_create"),
        ("calendarId", "other"),
        ("requestId", "other"),
        ("timeZone", "UTC"),
        ("extra", "field"),
    ] {
        let mut r = pair["receipt"].clone();
        r[key] = json!(value);
        let mut d = confirmed(w);
        assert_eq!(
            dispatch(&mut d, &w.to_string(), 999, zone, |_| Ok(r.to_string())),
            Err(Unknown)
        );
        blocked(&mut d, w);
    }
    for error in [Rejected, Conflict, Unknown] {
        let mut d = confirmed(w);
        let result = dispatch(&mut d, &w.to_string(), 999, zone, |_| Err(error));
        assert!(result.is_err());
        blocked(&mut d, w);
    }
}

#[test]
fn confirm_once_and_allow_only_an_update_after_creation() {
    let pair = fixture(false);
    let w = &pair["wire"];
    let mut device = confirmed(w);
    assert_eq!(device.confirm_reviewed(&w.to_string()), Err(Rejected));
    dispatch(&mut device, &w.to_string(), 1, zone, |_| {
        Ok(pair["receipt"].to_string())
    })
    .unwrap();
    assert_eq!(device.confirm_reviewed(&w.to_string()), Err(Rejected));
    let mut second = w.clone();
    second["command"]["requestId"] = json!("new");
    device.confirm_reviewed(&second.to_string()).unwrap();
    blocked(&mut device, &second);
}

#[test]
fn unknown_save_blocks_new_request_ids_too() {
    let pair = fixture(false);
    let mut w = pair["wire"].clone();
    let mut d = confirmed(&pair["wire"]);
    assert_eq!(
        dispatch(&mut d, &w.to_string(), 999, zone, |_| Err(Unknown)),
        Err(Unknown)
    );
    w["command"]["requestId"] = json!("different");
    assert_eq!(d.confirm_reviewed(&w.to_string()), Err(Rejected));
    blocked(&mut d, &w);
}
