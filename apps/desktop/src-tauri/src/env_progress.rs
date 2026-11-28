//! Live progress of installs, shared by the CLI (prints it) and the app (`env-changed` events).
//!
//! The app registers a notifier; it is called when a component starts, finishes, or moves by at
//! least a few percent, so the webview does not re-read the status for every downloaded chunk.

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

type Notifier = Box<dyn Fn() + Send + Sync>;

static STATE: Mutex<BTreeMap<String, f32>> = Mutex::new(BTreeMap::new());
static NOTIFIER: OnceLock<Notifier> = OnceLock::new();
static LAST: Mutex<BTreeMap<String, f32>> = Mutex::new(BTreeMap::new());

pub fn set_notifier(notifier: Notifier) {
    let _ = NOTIFIER.set(notifier);
}

fn notify() {
    if let Some(notifier) = NOTIFIER.get() {
        notifier();
    }
}

/// Component is being installed, `fraction` in 0..=1.
pub fn set(name: &str, fraction: f32) {
    let fraction = fraction.clamp(0.0, 1.0);
    STATE.lock().unwrap().insert(name.to_string(), fraction);
    let mut last = LAST.lock().unwrap();
    let previous = last.get(name).copied();
    if previous.is_none_or(|p| (fraction - p).abs() >= 0.03 || fraction >= 1.0) {
        last.insert(name.to_string(), fraction);
        drop(last);
        notify();
    }
}

pub fn finish(name: &str) {
    STATE.lock().unwrap().remove(name);
    LAST.lock().unwrap().remove(name);
    notify();
}

pub fn get(name: &str) -> Option<f32> {
    STATE.lock().unwrap().get(name).copied()
}

pub fn any_active() -> bool {
    !STATE.lock().unwrap().is_empty()
}
