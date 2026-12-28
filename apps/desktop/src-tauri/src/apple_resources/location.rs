use crate::notifications::place;
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

pub(super) const TOOLS_VERSION: u64 = 16;
pub(super) const SOURCE: &str = "apple-location";
pub(super) const OPERATION: &str = "apple_location_current";

extern "C" {
    fn yonder_apple_location_status() -> i32;
}

pub(super) fn status() -> i32 {
    unsafe { yonder_apple_location_status() }
}

fn checked_time(cancelled: &AtomicBool, expires_at_ms: u64) -> Result<i64, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "cancelled")?
        .as_millis();
    if cancelled.load(Ordering::SeqCst) || now >= expires_at_ms.into() {
        return Err("cancelled".into());
    }
    i64::try_from(now).map_err(|_| "cancelled".into())
}

// Run only inside commands::perform, which binds the account, device and grant
// revision before dispatch and checks them again before releasing the receipt.
pub(super) async fn read(
    local: &str,
    target: &str,
    args: &Value,
    cancelled: &AtomicBool,
    expires_at_ms: u64,
) -> Result<Value, String> {
    let include_address = args == &json!({"includeAddress": true});
    if !include_address && !args.as_object().is_some_and(|args| args.is_empty()) {
        return Err("operation_failed".into());
    }
    if local.trim().is_empty() || local != target {
        return Err("cancelled".into());
    }
    let permission = status();
    if !matches!(permission, 1 | 2) {
        return Err("permission_denied".into());
    }
    let start = checked_time(cancelled, expires_at_ms)?;
    let result = place::current_location_for(local, target, start).await;
    let after = status();
    let end = checked_time(cancelled, expires_at_ms)?;
    if after != permission {
        return Err("permission_denied".into());
    }
    let fix = result.map_err(|reason| match reason {
        "location_permission_required" => "permission_denied",
        "interrupted" | "invalid_request" => "cancelled",
        _ => "unavailable",
    })?;
    if !(start..=end).contains(&fix.acquired_at_ms)
        || fix.approximate != (permission == 2)
        || !(-90.0..=90.0).contains(&fix.latitude)
        || !(-180.0..=180.0).contains(&fix.longitude)
        || !fix.horizontal_accuracy_meters.is_finite()
        || fix.horizontal_accuracy_meters < 0.0
    {
        return Err("unavailable".into());
    }
    let mut receipt = json!({
        "kind": OPERATION,
        "deviceId": local,
        "latitude": fix.latitude,
        "longitude": fix.longitude,
        "horizontalAccuracyMeters": fix.horizontal_accuracy_meters,
        "acquiredAtMs": fix.acquired_at_ms,
        "approximate": fix.approximate,
    });
    // Leave time for the coordinate receipt even if the address service is unavailable.
    let budget = expires_at_ms.saturating_sub(end as u64 + 500).min(2_500);
    if include_address && !fix.approximate && budget > 0 {
        if let Some(address) = place::current_address(&fix, budget).await {
            receipt["address"] = Value::String(address);
        }
        checked_time(cancelled, expires_at_ms)?;
        if status() != permission {
            return Err("permission_denied".into());
        }
    }
    Ok(receipt)
}
