use super::{Job, Result};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Weak},
    time::Duration,
};
use tauri::AppHandle;
use tauri_plugin_background_tasks::device_media;

pub(super) fn begin(app: &AppHandle, job: &Arc<Job>, foreground: bool) -> Result<()> {
    let id = job.key();
    device_media(
        app,
        json!({"action":"begin","id":id,"foreground":foreground}),
    )?;
    let parent = Arc::downgrade(job);
    let app = app.clone();
    std::thread::spawn(move || watch(&app, &id, parent));
    Ok(())
}
fn watch(app: &AppHandle, id: &str, parent: Weak<Job>) {
    while parent.strong_count() > 0 {
        std::thread::sleep(Duration::from_millis(500));
        let Some(job) = parent.upgrade() else { break };
        if job.check().is_err() || device_media(app, json!({"action":"active","id":id})).is_err() {
            job.stop.store(true, std::sync::atomic::Ordering::Release);
            break;
        }
    }
    let _ = device_media(app, json!({"action":"finish","id":id}));
}
impl Job {
    pub(super) fn key(&self) -> String {
        self.key.to_string()
    }
    pub(super) fn mobile(&self, mut data: Value) -> Result<()> {
        self.check()?;
        data["id"] = Value::String(self.key());
        device_media(&self.app, data)?;
        self.check()
    }
}
