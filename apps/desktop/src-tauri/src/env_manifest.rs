//! The runtime manifest `env-manifest.json`: what `yonder-env` may install, and from where.
//!
//! The manifest is embedded in the binary. Nothing outside it is ever downloaded: a component
//! lists, per platform, the artifacts to fetch; every artifact lists its sources (domestic
//! mirrors first, the official host last) and one SHA-256 per source. A source whose hash is
//! unknown is written `"sha256": null, "needsHash": true`, and the component then refuses to
//! install instead of skipping verification.

use serde::Deserialize;
use std::collections::BTreeMap;

pub const EMBEDDED: &str = include_str!("../env-manifest.json");

/// Platform key used by the manifest, or `None` where the runtime is not offered.
pub fn platform_key() -> Option<&'static str> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("darwin-arm64")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some("darwin-x64")
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Some("windows-x64")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some("linux-x64")
    } else {
        None
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    pub schema: u32,
    pub components: Vec<Component>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Component {
    pub name: String,
    pub version: String,
    /// `download` fetches artifacts; `bundled` is synced from the app's own resources.
    pub origin: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    /// The component whose shims receive this component's `shim_env` (pywheels extends python).
    #[serde(default)]
    pub extends: Option<String>,
    /// Variables added to the extended component's shims. `{component}` and `{runtime}` expand
    /// to paths; the value is put in front of any value the caller already has.
    #[serde(default)]
    pub shim_env: BTreeMap<String, String>,
    pub selftest: SelfTest,
    pub platforms: BTreeMap<String, PlatformEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTest {
    /// First element is a shim name from `runtime/bin`.
    #[serde(default)]
    pub argv: Vec<String>,
    pub timeout_sec: Option<u64>,
    /// Run every top-level script of `runtime/artifact-scripts` with `--help`.
    #[serde(default)]
    pub scripts_help: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformEntry {
    #[serde(default)]
    pub artifacts: Vec<Artifact>,
    #[serde(default)]
    pub shims: Vec<Shim>,
    /// Files that must exist after install (`@runtime/`, `@browsers/` or component-relative).
    #[serde(default)]
    pub required_files: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Artifact {
    pub id: String,
    /// `tar.gz`, `zip`, `dmg`, `msi` or `deb-tar.gz`.
    pub archive: String,
    /// Destination: empty = the component directory; `@runtime/x`, `@browsers/x` or a
    /// component-relative path otherwise.
    #[serde(default)]
    pub extract_to: Option<String>,
    #[serde(default)]
    pub strip_components: usize,
    /// A file written into the destination once extraction succeeded (Playwright's marker).
    #[serde(default)]
    pub marker: Option<String>,
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub url: String,
    pub sha256: Option<String>,
    pub size: Option<u64>,
    #[serde(default)]
    pub needs_hash: bool,
}

/// One command placed in `runtime/bin`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shim {
    pub name: String,
    /// Component-relative target file.
    pub path: Option<String>,
    /// Alternative to `path`: a file name searched for below the component directory, optionally
    /// inside a directory called `parent`.
    pub find: Option<String>,
    pub parent: Option<String>,
    /// A script run through another shim (`pdftoppm` runs a Python file).
    pub runner: Option<String>,
    pub script: Option<String>,
}

impl Manifest {
    pub fn embedded() -> Manifest {
        Manifest::parse(EMBEDDED).expect("env-manifest.json is invalid")
    }

    pub fn parse(text: &str) -> Result<Manifest, String> {
        let manifest: Manifest = serde_json::from_str(text).map_err(|e| format!("manifest: {e}"))?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn component(&self, name: &str) -> Option<&Component> {
        self.components.iter().find(|c| c.name == name)
    }

    fn validate(&self) -> Result<(), String> {
        if self.schema != 1 {
            return Err(format!("manifest: unsupported schema {}", self.schema));
        }
        for component in &self.components {
            if !matches!(component.origin.as_str(), "download" | "bundled") {
                return Err(format!("manifest: {} has origin {}", component.name, component.origin));
            }
            for (platform, entry) in &component.platforms {
                for artifact in &entry.artifacts {
                    let known = ["tar.gz", "zip", "dmg", "msi", "deb-tar.gz"];
                    if !known.contains(&artifact.archive.as_str()) {
                        return Err(format!("manifest: {} {platform}: archive {}", component.name, artifact.archive));
                    }
                    if artifact.sources.is_empty() {
                        return Err(format!("manifest: {} {platform}: {} has no source", component.name, artifact.id));
                    }
                    for source in &artifact.sources {
                        match &source.sha256 {
                            Some(hash) if is_sha256(hash) => {}
                            None if source.needs_hash => {}
                            _ => return Err(format!("manifest: {} {}: bad sha256", component.name, source.url)),
                        }
                    }
                }
            }
        }
        Ok(())
    }
}

pub fn is_sha256(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Component {
    /// The entry for this platform, or the platform-independent `any` entry.
    pub fn entry(&self, platform: &str) -> Option<&PlatformEntry> {
        self.platforms.get(platform).or_else(|| self.platforms.get("any"))
    }

    /// A source without a verified hash blocks the whole component (never skipped).
    pub fn unverified_source(&self, platform: &str) -> Option<String> {
        let entry = self.entry(platform)?;
        entry
            .artifacts
            .iter()
            .flat_map(|a| a.sources.iter())
            .find(|s| s.needs_hash || s.sha256.is_none())
            .map(|s| s.url.clone())
    }
}

#[cfg(test)]
#[path = "env_manifest_test.rs"]
mod tests;
