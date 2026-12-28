// Standalone rustc --test harness. No native frameworks, device, or permission prompts.
mod location;

use serde_json::{json, Value};
use std::{
    cell::Cell,
    future::Future,
    sync::atomic::{AtomicBool, Ordering},
    task::{Context, Poll, Waker},
};

thread_local! {
    static STATUS: Cell<i32> = const { Cell::new(1) };
    static START: Cell<i64> = const { Cell::new(0) };
    static GEOCODES: Cell<u32> = const { Cell::new(0) };
}

#[no_mangle]
extern "C" fn yonder_apple_location_status() -> i32 {
    STATUS.get()
}

mod notifications {
    pub mod place {
        use super::super::{Poll, GEOCODES, START, STATUS};

        pub async fn current_address(fix: &Fix, budget: u64) -> Option<String> {
            assert!(!fix.approximate);
            assert!(budget > 0 && budget <= 2500);
            GEOCODES.set(GEOCODES.get() + 1);
            (GEOCODES.get() == 1).then(|| "Example Road".into())
        }

        pub struct Fix {
            pub latitude: f64,
            pub longitude: f64,
            pub acquired_at_ms: i64,
            pub horizontal_accuracy_meters: f64,
            pub approximate: bool,
        }

        pub async fn current_location_for(local: &str, target: &str, start: i64) -> Result<Fix, &'static str> {
            assert_eq!(local, target);
            assert!(start > 0);
            assert_eq!(START.replace(start), 0);
            let mut waiting = true;
            std::future::poll_fn(|_| {
                if std::mem::take(&mut waiting) {
                    Poll::Pending
                } else {
                    Poll::Ready(())
                }
            })
            .await;
            Ok(Fix {
                latitude: 0.0,
                longitude: 0.0,
                acquired_at_ms: if local == "stale" { start - 1 } else { start },
                horizontal_accuracy_meters: 800.0,
                approximate: STATUS.get() == 2 && local != "wrong_precision",
            })
        }
    }
}

fn read(
    local: &str,
    target: &str,
    args: Value,
    expires: u64,
    during: impl FnOnce(&AtomicBool),
) -> Result<Value, String> {
    START.set(0);
    let stop = AtomicBool::new(false);
    let mut future = std::pin::pin!(location::read(local, target, &args, &stop, expires));
    let mut cx = Context::from_waker(Waker::noop());
    match future.as_mut().poll(&mut cx) {
        Poll::Ready(result) => {
            assert_eq!(START.get(), 0);
            result
        }
        Poll::Pending => {
            during(&stop);
            let Poll::Ready(result) = future.as_mut().poll(&mut cx) else {
                panic!("unexpected second request")
            };
            result
        }
    }
}

#[test]
fn returns_only_the_requested_device_sample() {
    assert_eq!((location::SOURCE, location::TOOLS_VERSION), ("apple-location", 16));
    for status in [1, 2] {
        STATUS.set(status);
        let receipt = read("phone", "phone", json!({}), u64::MAX, |_| {}).unwrap();
        assert_eq!(
            receipt,
            json!({
                "kind": "apple_location_current", "deviceId": "phone", "latitude": 0.0,
                "longitude": 0.0, "acquiredAtMs": START.get(), "horizontalAccuracyMeters": 800.0,
                "approximate": status == 2
            })
        );
    }
}

#[test]
fn never_requests_for_wrong_target_model_args_expiry_or_denial() {
    let never = |_: &AtomicBool| panic!("unexpected native read");
    assert!(read("phone", "mac", json!({}), u64::MAX, never).is_err());
    for args in [
        json!(null),
        json!({"deviceId":"other"}),
        json!({"history":true}),
        json!({"startMs":1}),
        json!({"includeAddress":false}),
        json!({"includeAddress":true,"history":true}),
    ] {
        assert!(read("phone", "phone", args, u64::MAX, never).is_err());
    }
    assert!(read("phone", "phone", json!({}), 1, never).is_err());
    for status in [0, 3, 4, 6] {
        STATUS.set(status);
        assert!(read("phone", "phone", json!({}), u64::MAX, never).is_err());
    }
}

#[test]
fn only_an_explicit_precise_fix_can_request_an_optional_address() {
    GEOCODES.set(0);
    let requested = json!({"includeAddress":true});
    STATUS.set(2);
    read("phone", "phone", requested.clone(), u64::MAX, |_| {}).unwrap();
    STATUS.set(1);
    read("phone", "phone", json!({}), u64::MAX, |_| {}).unwrap();
    assert_eq!(GEOCODES.get(), 0);
    let with = read("phone", "phone", requested.clone(), u64::MAX, |_| {}).unwrap();
    assert_eq!(with["address"], "Example Road");
    let missing = read("phone", "phone", requested, u64::MAX, |_| {}).unwrap();
    assert!(missing.get("address").is_none());
    assert_eq!(missing["horizontalAccuracyMeters"], 800.0);
    assert_eq!(GEOCODES.get(), 2);
}

#[test]
fn discards_late_stale_or_more_precise_fixes() {
    let cancelled = read("phone", "phone", json!({}), u64::MAX, |stop| {
        stop.store(true, Ordering::SeqCst)
    });
    assert_eq!(cancelled, Err("cancelled".into()));
    for after in [2, 3] {
        STATUS.set(1);
        let result = read("phone", "phone", json!({}), u64::MAX, |_| STATUS.set(after));
        assert_eq!(result, Err("permission_denied".into()));
    }
    STATUS.set(2);
    for id in ["stale", "wrong_precision"] {
        assert_eq!(read(id, id, json!({}), u64::MAX, |_| {}), Err("unavailable".into()));
    }
}
