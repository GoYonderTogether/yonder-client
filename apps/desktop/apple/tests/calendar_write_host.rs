// Offline test host only. Each temporary working directory represents one isolated target.
// All processes for that target share one barrier, irrespective of request ID.
#[path = "../../src-tauri/src/apple_resources/calendar_write.rs"]
mod calendar_write;

use calendar_write::{
    dispatch, Device, Grant,
    NativeFailure::{self, *},
};
use serde_json::{json, Value};
use std::{
    ffi::{c_char, CStr, CString},
    fs::{self, File},
    io::Write,
    process::{self, Command},
};

const PENDING: &str = "calendar.pending";

extern "C" {
    fn fixture_write(
        input: *const c_char,
        lose_readback: bool,
        output: *mut c_char,
        capacity: usize,
    ) -> i32;
}

fn native(input: &str, mode: &str) -> Result<String, NativeFailure> {
    let input = CString::new(input).unwrap();
    let mut output = [0 as c_char; 16384];
    // SAFETY: pointers stay live throughout this synchronous call. Success means
    // the bridge wrote a NUL-terminated string within the supplied capacity.
    let status = unsafe {
        fixture_write(
            input.as_ptr(),
            mode == "lost",
            output.as_mut_ptr(),
            output.len(),
        )
    };
    match status {
        0 => {}
        1 => return Err(Rejected),
        2 => return Err(Conflict),
        _ => return Err(Unknown),
    }
    let result = unsafe { CStr::from_ptr(output.as_ptr()) }.to_str().unwrap();
    if mode == "crash" {
        // Native save and readback succeeded. Simulate process loss before Rust validation.
        process::exit(85);
    }
    if mode == "mismatch" {
        let mut changed: Value = serde_json::from_str(result).unwrap();
        changed["title"] = json!("altered");
        return Ok(changed.to_string());
    }
    Ok(result.to_owned())
}

fn send(device: &mut Device<'_>, wire: Value, mode: &str) -> Result<Value, NativeFailure> {
    let wire = wire.to_string();
    device.confirm_reviewed(&wire)?;
    let mut owned = false;
    let result = dispatch(
        device,
        &wire,
        500,
        |zone| zone == "Asia/Shanghai",
        |input| {
            // Exclusive creation also rejects an empty or partially written marker.
            let mut pending = File::create_new(PENDING).map_err(|_| Unknown)?;
            pending.write_all(b"pending").map_err(|_| Unknown)?;
            pending.sync_all().map_err(|_| Unknown)?;
            File::open(".")
                .and_then(|dir| dir.sync_all())
                .map_err(|_| Unknown)?;
            owned = true;
            assert_ne!(mode, "blocked", "unexpected second native call");
            if mode == "race" {
                let competitor = Command::new(std::env::current_exe().unwrap())
                    .arg("blocked")
                    .status()
                    .unwrap();
                assert!(competitor.success());
                assert!(fs::exists(PENDING).unwrap());
            }
            native(input, mode)
        },
    );
    // Never release another process's marker or trust a native Ok before dispatch verifies it.
    if owned && !matches!(result, Err(Unknown)) {
        fs::remove_file(PENDING).unwrap();
    }
    result.map(|output| serde_json::from_str(&output).unwrap())
}

fn fixture() -> Device<'static> {
    let mut d = Device::default();
    d.enabled = true;
    d.version = Some(1);
    d.account_id = "a";
    d.device_id = "d";
    d.grant = Some(Grant {
        connector_id: "apple-calendar-write",
        account_id: "a",
        device_id: "d",
        connection_id: "w",
        revision: 2,
        isolated_calendar: "cal1",
        created_event: None,
    });
    d
}

fn request(id: &str, previous: Option<&str>, title: &str) -> Value {
    let mut command = json!({"operation":"apple_calendar_create", "calendarId":"cal1",
        "requestId":id, "title":title, "startsAt":"2027-01-02T02:00:00.000Z",
        "endsAt":"2027-01-02T03:00:00.000Z", "timeZone":"Asia/Shanghai"});
    if let Some(revision) = previous {
        command["operation"] = json!("apple_calendar_update");
        command["eventId"] = json!("evt1");
        command["expectedRevision"] = json!(revision);
    }
    json!({"accountId":"a", "deviceId":"d", "connectionId":"w", "revision":2,
        "expiresAt":1000, "command":command})
}

fn child(mode: &str) {
    let mut device = fixture();
    let create = request("first", None, "隔离测试");
    match mode {
        "success" => {
            let mut old = fixture();
            old.grant.as_mut().unwrap().connector_id = "apple-calendar";
            assert_eq!(send(&mut old, create.clone(), "blocked"), Err(Rejected));
            assert_eq!(
                send(&mut Device::default(), create.clone(), "blocked"),
                Err(Rejected)
            );
            assert!(!fs::exists(PENDING).unwrap());
            let first = send(&mut device, create, mode).unwrap();
            assert_eq!(first["revision"], "v1");
            let stale = request("stale", Some("v0"), "不应保存");
            assert_eq!(send(&mut device, stale, mode), Err(Conflict));
            let changed = send(&mut device, request("change", Some("v1"), "改期"), mode).unwrap();
            assert_eq!(changed["revision"], "v2");
            assert_eq!(changed["title"], "改期");
            let restored = send(
                &mut device,
                request("restore", Some("v2"), "隔离测试"),
                mode,
            )
            .unwrap();
            assert_eq!(restored["revision"], "v3");
            for key in [
                "eventId",
                "calendarId",
                "startsAt",
                "endsAt",
                "timeZone",
                "title",
            ] {
                assert_eq!(restored[key], first[key]);
            }
            assert!(!fs::exists(PENDING).unwrap());
        }
        "race" => {
            assert!(send(&mut device, create, mode).is_ok());
            assert!(!fs::exists(PENDING).unwrap());
        }
        "blocked" => {
            let before = fs::read(PENDING).unwrap();
            assert_eq!(send(&mut device, create, mode), Err(Unknown));
            let fresh = request("different", None, "不同请求");
            assert_eq!(send(&mut fixture(), fresh, mode), Err(Unknown));
            assert_eq!(fs::read(PENDING).unwrap(), before);
        }
        "lost" | "crash" | "mismatch" => {
            assert_eq!(send(&mut device, create, mode), Err(Unknown));
            assert!(fs::exists(PENDING).unwrap());
        }
        _ => unreachable!(),
    }
}

fn main() {
    if let Some(mode) = std::env::args().nth(1) {
        return child(&mode);
    }
    for case in ["success", "race", "lost", "mismatch", "crash"] {
        fs::create_dir(case).unwrap();
        let spawn = |mode: &str| {
            Command::new(std::env::current_exe().unwrap())
                .current_dir(case)
                .arg(mode)
                .status()
                .unwrap()
                .code()
        };
        assert_eq!(spawn(case), Some(if case == "crash" { 85 } else { 0 }));
        if matches!(case, "lost" | "mismatch" | "crash") {
            assert_eq!(spawn("blocked"), Some(0));
        }
        println!("passed: {case}");
    }
}
