// Isolated contract only. Imported by tests.rs, never registered as an Apple resource.
use serde::{Deserialize, Serialize};

#[derive(Debug, PartialEq)]
pub enum NativeFailure {
    Rejected,
    Conflict,
    Unknown,
}

#[derive(PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Wire {
    account_id: String,
    device_id: String,
    connection_id: String,
    revision: u64,
    expires_at: u64,
    command: Command,
}

#[derive(PartialEq, Deserialize, Serialize)]
#[serde(tag = "operation", deny_unknown_fields)]
enum Command {
    #[serde(rename = "apple_calendar_create")]
    Create(Event),
    #[serde(rename = "apple_calendar_update", rename_all = "camelCase")]
    Update {
        event_id: String,
        expected_revision: String,
        #[serde(flatten)]
        event: Event,
    },
}

#[derive(PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Event {
    request_id: String,
    calendar_id: String,
    title: String,
    starts_at: String,
    ends_at: String,
    time_zone: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Receipt {
    kind: String,
    event_id: String,
    revision: String,
    #[serde(flatten)]
    event: Event,
}

// All fields below come from the device, never the wire. No active grant by default.
pub struct Grant<'a> {
    pub connector_id: &'a str,
    pub account_id: &'a str,
    pub device_id: &'a str,
    pub connection_id: &'a str,
    pub revision: u64,
    pub isolated_calendar: &'a str,
    pub created_event: Option<String>,
}

#[derive(Default)]
pub struct Device<'a> {
    pub enabled: bool,
    pub version: Option<u32>,
    pub account_id: &'a str,
    pub device_id: &'a str,
    pub grant: Option<Grant<'a>>,
    // Set only by explicit device confirmation. No deserialization from an incoming request.
    confirmed: Option<Wire>,
    consumed: std::collections::HashSet<String>,
    unresolved: bool,
}

impl Device<'_> {
    /// Only a trusted confirmation action may supply the exact request shown on device.
    /// A fresh test session owns a fresh device. This ledger does not survive restart.
    pub fn confirm_reviewed(&mut self, reviewed: &str) -> Result<(), NativeFailure> {
        use NativeFailure::Rejected;
        if self.unresolved || self.confirmed.is_some() || !reviewed.trim_start().starts_with('{') {
            return Err(Rejected);
        }
        let wire: Wire = serde_json::from_str(reviewed).map_err(|_| Rejected)?;
        let event = match &wire.command {
            Command::Create(event) | Command::Update { event, .. } => event,
        };
        if self.consumed.contains(&event.request_id) {
            return Err(Rejected);
        }
        self.confirmed = Some(wire);
        Ok(())
    }
}

fn text(value: &str, limit: usize) -> bool {
    !value
        .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
        .is_empty()
        && !value.chars().any(char::is_control)
        && value.chars().count() <= limit
}

// Fixed-width UTC makes lexical ordering chronological. No desktop-only time dependency on iOS.
fn instant(s: &str) -> bool {
    if s.len() != 24
        || !s
            .bytes()
            .zip(b"0000-00-00T00:00:00.000Z")
            .all(|(c, &pattern)| {
                if pattern == b'0' {
                    c.is_ascii_digit()
                } else {
                    c == pattern
                }
            })
    {
        return false;
    }
    let year = s[..4].parse::<u32>().unwrap();
    let days = match &s[5..7] {
        "02" if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => "29",
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    year != 0
        && &s[8..10] != "00"
        && &s[8..10] <= days
        && &s[11..13] < "24"
        && &s[14..16] < "60"
        && &s[17..19] < "60"
}

pub fn dispatch(
    device: &mut Device<'_>,
    wire_json: &str,
    now_ms: u64,
    is_iana_zone: impl FnOnce(&str) -> bool,
    native: impl FnOnce(&str) -> Result<String, NativeFailure>,
) -> Result<String, NativeFailure> {
    use NativeFailure::{Rejected, Unknown};
    let grant = device.grant.as_ref().ok_or(Rejected)?;
    if !device.enabled
        || device.version != Some(1)
        || grant.connector_id != "apple-calendar-write"
        || !wire_json.trim_start().starts_with('{')
    {
        return Err(Rejected);
    }
    let wire: Wire = serde_json::from_str(wire_json).map_err(|_| Rejected)?;
    if device.confirmed.as_ref() != Some(&wire)
        || wire.account_id != device.account_id
        || wire.device_id != device.device_id
        || wire.account_id != grant.account_id
        || wire.device_id != grant.device_id
        || wire.connection_id != grant.connection_id
        || wire.revision != grant.revision
        || !(1..=9_007_199_254_740_991).contains(&wire.revision)
        || wire.expires_at <= now_ms
        || wire.expires_at > 9_007_199_254_740_991
        || ![&wire.account_id, &wire.device_id, &wire.connection_id]
            .iter()
            .all(|s| text(s, 1024))
    {
        return Err(Rejected);
    }
    let (kind, event) = match &wire.command {
        Command::Create(event) if grant.created_event.is_none() => ("apple_calendar_create", event),
        Command::Create(_) => return Err(Rejected),
        Command::Update {
            event_id,
            expected_revision,
            event,
        } => {
            if grant.created_event.as_ref() != Some(event_id)
                || !text(event_id, 1024)
                || !text(expected_revision, 1024)
            {
                return Err(Rejected);
            }
            ("apple_calendar_update", event)
        }
    };
    if event.calendar_id != grant.isolated_calendar
        || !text(&event.request_id, 1024)
        || !text(&event.calendar_id, 1024)
        || !text(&event.title, 512)
        || !instant(&event.starts_at)
        || !instant(&event.ends_at)
        || event.starts_at >= event.ends_at
        || !text(&event.time_zone, 128)
        || !event.time_zone.as_bytes()[0].is_ascii_alphabetic()
        || !is_iana_zone(&event.time_zone)
    {
        return Err(Rejected);
    }
    let input = serde_json::to_string(&wire.command).map_err(|_| Rejected)?;
    // Consume even if the native result is lost. Never retry an ambiguous save.
    device.confirmed = None;
    device.consumed.insert(event.request_id.clone());
    device.unresolved = true;
    let output = native(&input).inspect_err(|e| {
        device.unresolved = *e == Unknown;
    })?;
    if !output.trim_start().starts_with('{') {
        return Err(Unknown);
    }
    let receipt: Receipt = serde_json::from_str(&output).map_err(|_| Unknown)?;
    if receipt.kind != kind
        || receipt.event != *event
        || !text(&receipt.event_id, 1024)
        || !text(&receipt.revision, 1024)
    {
        return Err(Unknown);
    }
    if let Command::Update {
        event_id,
        expected_revision,
        ..
    } = &wire.command
    {
        if receipt.event_id != *event_id || receipt.revision == *expected_revision {
            return Err(Unknown);
        }
    }
    if let Some(grant) = device.grant.as_mut() {
        grant.created_event = Some(receipt.event_id);
    }
    device.unresolved = false;
    Ok(output)
}

#[cfg(test)]
#[path = "calendar_write_tests.rs"]
mod tests;
