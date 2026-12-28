//! Isolated read-only reconciliation. No writer, confirmation or dispatch callback.
//! The current grant and the two local readers are trusted independently of the caller.
use super::calendar_write::{
    Device,
    NativeFailure::{self, Rejected, Unknown},
};
use serde_json::Value;

pub fn verify(
    device: &Device<'_>,
    reviewed: &Value,
    read_pending: impl FnOnce() -> Result<Value, NativeFailure>,
    read_source: impl FnOnce() -> Result<Value, NativeFailure>,
) -> Result<Value, NativeFailure> {
    let grant = device.grant.as_ref().ok_or(Rejected)?;
    let command = &reviewed["command"];
    if !device.enabled
        || device.version != Some(1)
        || grant.connector_id != "apple-calendar-write"
        || grant.account_id != device.account_id
        || grant.device_id != device.device_id
        || [
            grant.account_id,
            grant.device_id,
            grant.connection_id,
            grant.isolated_calendar,
        ]
        .iter()
        .any(|v| v.trim().is_empty())
        || grant.revision == 0
        || reviewed["accountId"] != grant.account_id
        || reviewed["deviceId"] != grant.device_id
        || reviewed["connectionId"] != grant.connection_id
        || reviewed["revision"] != grant.revision
        || command["calendarId"] != grant.isolated_calendar
    {
        return Err(Rejected);
    }
    // Only an already dispatched request can be checked. Its deadline permits no new write.
    if read_pending()? != *reviewed {
        return Err(Unknown);
    }
    let source = read_source()?;
    let [event] = source["events"].as_array().ok_or(Unknown)?.as_slice() else {
        return Err(Unknown);
    };
    let saved = &source["saved"];
    for key in ["eventId", "revision"] {
        if !saved[key].as_str().is_some_and(|v| !v.trim().is_empty()) {
            return Err(Unknown);
        }
    }
    match command["operation"].as_str() {
        Some("apple_calendar_create")
            if saved.get("previousId") == Some(&Value::Null)
                && saved.get("previousRevision") == Some(&Value::Null) => {}
        Some("apple_calendar_update")
            if command["eventId"] == saved["eventId"]
                && saved["previousId"] == command["eventId"]
                && command["expectedRevision"]
                    .as_str()
                    .is_some_and(|v| !v.trim().is_empty())
                && saved["previousRevision"] == command["expectedRevision"]
                && saved["revision"] != command["expectedRevision"] => {}
        _ => return Err(Unknown),
    }
    let mut expected = command.clone();
    let fields = expected.as_object_mut().ok_or(Unknown)?;
    fields.remove("operation");
    fields.remove("requestId");
    fields.remove("expectedRevision");
    expected["eventId"] = saved["eventId"].clone();
    expected["revision"] = saved["revision"].clone();
    if source["command"] != *command || *event != expected {
        return Err(Unknown);
    }
    let mut receipt = event.clone();
    receipt["requestId"] = command["requestId"].clone();
    receipt["kind"] = command["operation"].clone();
    Ok(receipt)
}
