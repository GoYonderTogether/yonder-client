use std::ffi::c_void;
use tauri::async_runtime::{channel, Sender};

#[path = "notifications_place_policy.rs"]
mod policy;
#[cfg(target_os = "ios")]
pub use policy::PlaceTransition;

type Reply = extern "C" fn(*mut c_void, i32);
type LocationReply = extern "C" fn(*mut c_void, i32, f64, f64, f64, i64, bool);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationFix {
    pub(crate) latitude: f64,
    pub(crate) longitude: f64,
    pub(crate) horizontal_accuracy_meters: f64,
    pub(crate) acquired_at_ms: i64,
    pub(crate) approximate: bool,
}

extern "C" {
    fn yonder_apple_prepare_location(context: *mut c_void, reply: Reply);
    fn yonder_apple_current_location(requested_at_ms: i64, context: *mut c_void, reply: LocationReply);
}

#[cfg(target_os = "ios")]
extern "C" {
    fn yonder_ios_prepare_place_reminder(context: *mut c_void, reply: Reply);
    fn yonder_ios_schedule_place_transition(
        latitude: f64,
        longitude: f64,
        chinese: bool,
        on_exit: bool,
        context: *mut c_void,
        reply: Reply,
    );
    fn yonder_ios_place_reminder_pending(context: *mut c_void, reply: Reply);
    fn yonder_ios_cancel_place_reminder(context: *mut c_void, reply: Reply);
}

extern "C" fn receive(context: *mut c_void, code: i32) {
    let sender = unsafe { Box::from_raw(context.cast::<Sender<i32>>()) };
    let _ = sender.try_send(code);
}

async fn invoke(call: impl FnOnce(*mut c_void, Reply)) -> i32 {
    let (sender, mut response) = channel(1);
    call(Box::into_raw(Box::new(sender)).cast(), receive);
    response.recv().await.unwrap_or(5)
}

#[cfg(target_os = "ios")]
pub async fn prepare() -> Result<(), &'static str> {
    policy::outcome(invoke(|context, reply| unsafe { yonder_ios_prepare_place_reminder(context, reply) }).await)
}

#[cfg(target_os = "ios")]
pub async fn schedule(latitude: f64, longitude: f64, chinese: bool) -> Result<(), &'static str> {
    schedule_once(latitude, longitude, chinese, PlaceTransition::Arrival).await
}

#[cfg(target_os = "ios")]
pub async fn schedule_once(
    latitude: f64,
    longitude: f64,
    chinese: bool,
    transition: PlaceTransition,
) -> Result<(), &'static str> {
    if !(-90.0..=90.0).contains(&latitude) || !(-180.0..=180.0).contains(&longitude) {
        return Err("invalid_place");
    }
    policy::outcome(
        invoke(|context, reply| unsafe {
            yonder_ios_schedule_place_transition(latitude, longitude, chinese, transition.on_exit(), context, reply)
        })
        .await,
    )
}

#[cfg(target_os = "ios")]
pub async fn pending() -> bool {
    invoke(|context, reply| unsafe { yonder_ios_place_reminder_pending(context, reply) }).await == 1
}

#[cfg(target_os = "ios")]
pub async fn cancel() {
    let _ = invoke(|context, reply| unsafe { yonder_ios_cancel_place_reminder(context, reply) }).await;
}

#[cfg(target_os = "macos")]
fn check_location_services() -> Result<(), &'static str> {
    extern "C" {
        fn yonder_mac_location_enabled() -> bool;
    }
    if unsafe { yonder_mac_location_enabled() } {
        Ok(())
    } else {
        Err("location_services_disabled")
    }
}

pub async fn prepare_location() -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    check_location_services()?;
    match invoke(|context, reply| unsafe { yonder_apple_prepare_location(context, reply) }).await {
        0 => Ok(()),
        1 => Err("location_permission_required"),
        4 => Err("interrupted"),
        _ => Err("location_unavailable"),
    }
}

type LocationResult = Result<LocationFix, &'static str>;

extern "C" fn receive_location(
    context: *mut c_void,
    code: i32,
    latitude: f64,
    longitude: f64,
    horizontal_accuracy_meters: f64,
    acquired_at_ms: i64,
    approximate: bool,
) {
    let sender = unsafe { Box::from_raw(context.cast::<Sender<LocationResult>>()) };
    let result = match code {
        0 => Ok(LocationFix {
            latitude,
            longitude,
            horizontal_accuracy_meters,
            acquired_at_ms,
            approximate,
        }),
        1 => Err("location_permission_required"),
        4 => Err("interrupted"),
        6 => Err("location_timeout"),
        _ => Err("location_unavailable"),
    };
    let _ = sender.try_send(result);
}

#[cfg(target_os = "ios")]
pub async fn current_location() -> LocationResult {
    // Manual place capture retains its existing one-shot, recent-fix policy.
    read_location(0).await
}

// Local picker only. Never prompts, binds a connector or accepts a caller-supplied timestamp.
#[cfg(target_os = "macos")]
pub async fn current_location() -> LocationResult {
    use std::time::{SystemTime, UNIX_EPOCH};
    check_location_services()?;
    let start = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "location_unavailable")?
        .as_millis() as i64;
    read_location(start).await
}

async fn read_location(requested_at_ms: i64) -> LocationResult {
    let (sender, mut response) = channel::<LocationResult>(1);
    unsafe {
        yonder_apple_current_location(
            requested_at_ms,
            Box::into_raw(Box::new(sender)).cast(),
            receive_location,
        )
    };
    response.recv().await.unwrap_or(Err("location_unavailable"))
}

pub async fn current_address(fix: &LocationFix, timeout_ms: u64) -> Option<String> {
    use std::ffi::{c_char, CStr};
    extern "C" {
        fn yonder_apple_current_address(
            latitude: f64,
            longitude: f64,
            timeout_ms: u64,
            context: *mut c_void,
            reply: extern "C" fn(*mut c_void, *const c_char),
        );
    }
    extern "C" fn complete(context: *mut c_void, bytes: *const c_char) {
        let sender = unsafe { Box::from_raw(context.cast::<Sender<Option<String>>>()) };
        let address = if bytes.is_null() {
            None
        } else {
            unsafe { CStr::from_ptr(bytes) }.to_str().ok().map(str::to_owned)
        };
        let _ = sender.try_send(address);
    }
    let (tx, mut rx) = channel::<Option<String>>(1);
    unsafe {
        yonder_apple_current_address(
            fix.latitude,
            fix.longitude,
            timeout_ms,
            Box::into_raw(Box::new(tx)).cast(),
            complete,
        )
    };
    rx.recv().await.flatten()
}

// The caller supplies its authenticated local device ID and the command's target and lower bound.
pub async fn current_location_for(
    local_device_id: &str,
    target_device_id: &str,
    requested_at_ms: i64,
) -> LocationResult {
    policy::validate_target(local_device_id, target_device_id, requested_at_ms)?;
    let fix = read_location(requested_at_ms).await?;
    policy::validate_sample(requested_at_ms, fix.acquired_at_ms)?;
    Ok(fix)
}

#[cfg(target_os = "ios")]
#[tauri::command]
pub async fn location_samples(lease: String, mode: String) -> Result<serde_json::Value, &'static str> {
    use std::ffi::{c_char, CStr, CString};
    type Samples = Result<serde_json::Value, &'static str>;
    extern "C" {
        fn yonder_location_samples(
            key: *const c_char,
            mode: i32,
            context: *mut c_void,
            reply: extern "C" fn(*mut c_void, *const c_char),
        );
    }
    extern "C" fn receive_batch(context: *mut c_void, bytes: *const c_char) {
        let tx = unsafe { Box::from_raw(context.cast::<Sender<Samples>>()) };
        let result = if bytes.is_null() {
            Err("location_unavailable")
        } else {
            serde_json::from_slice(unsafe { CStr::from_ptr(bytes) }.to_bytes())
                .map_err(|_| "location_unavailable")
        };
        let _ = tx.try_send(result);
    }
    let mode = match mode.as_str() {
        "stop" => 0,
        "history" => 1,
        "recording" => 2,
        _ => return Err("invalid_request"),
    };
    if lease.len() != 36 || !lease.is_ascii() {
        return Err("invalid_request");
    }
    let key = CString::new(lease).map_err(|_| "invalid_request")?;
    let (tx, mut rx) = channel::<Samples>(1);
    unsafe {
        yonder_location_samples(key.as_ptr(), mode, Box::into_raw(Box::new(tx)).cast(), receive_batch)
    };
    rx.recv().await.unwrap_or(Err("location_unavailable"))
}
