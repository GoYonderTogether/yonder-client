//! `runtime/env.json`: which component versions are installed, from which source, when.

use crate::env_paths::Layout;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EnvJson {
    #[serde(default)]
    pub schema: u32,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub components: BTreeMap<String, Installed>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub version: String,
    /// ISO 8601, UTC.
    pub installed_at: String,
    pub artifacts: Vec<InstalledArtifact>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledArtifact {
    pub id: String,
    pub sha256: String,
    pub source: String,
}

impl EnvJson {
    /// A missing or unreadable file reads as "nothing installed".
    pub fn read(layout: &Layout) -> EnvJson {
        std::fs::read_to_string(layout.env_json())
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn write(&self, layout: &Layout) -> Result<(), String> {
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        let path = layout.env_json();
        std::fs::create_dir_all(&layout.root).map_err(|e| format!("create runtime: {e}"))?;
        let temp = path.with_extension("json.tmp");
        std::fs::write(&temp, text).map_err(|e| format!("write env.json: {e}"))?;
        std::fs::rename(&temp, &path).map_err(|e| format!("write env.json: {e}"))
    }
}

/// `2026-11-29T08:30:00Z` for a unix timestamp, without a date crate.
pub fn iso_utc(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rest = secs % 86_400;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

pub fn now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    iso_utc(secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_utc_matches_known_dates() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(iso_utc(1_795_942_200), "2026-11-29T08:50:00Z");
    }

    #[test]
    fn env_json_round_trips() {
        let layout = Layout::new(std::env::temp_dir().join(format!("yonder-env-store-{}", std::process::id())));
        let mut json = EnvJson { schema: 1, platform: "linux-x64".into(), ..Default::default() };
        json.components.insert(
            "node".into(),
            Installed { version: "22".into(), installed_at: now_iso(), artifacts: vec![] },
        );
        json.write(&layout).unwrap();
        assert_eq!(EnvJson::read(&layout).components["node"].version, "22");
        assert!(EnvJson::read(&Layout::new(layout.root.join("nope"))).components.is_empty());
        let _ = std::fs::remove_dir_all(&layout.root);
    }
}
