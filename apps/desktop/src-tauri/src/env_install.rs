//! Installing and repairing components. Everything is written below the runtime root and only
//! from manifest sources.
//!
//! One component is installed as: fetch each artifact (sources in order, hash checked), unpack
//! into a staging directory, swap it in as `components/<name>/<version>`, drop other versions,
//! check the files the manifest requires, record it in `env.json`. A failure removes the staging
//! directory and is appended to `doctor.log`; nothing half-installed is ever recorded.

use crate::env_archive;
use crate::env_doctor::log_line;
use crate::env_download;
use crate::env_manifest::{is_sha256, Component, Manifest};
use crate::env_paths::{progress as env_progress, Layout};
use crate::env_scripts;
use crate::env_shims;
use crate::env_store::{now_iso, EnvJson, Installed, InstalledArtifact};
use crate::local_files_text::link_like;
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::time::Duration;

fn lock_installation(layout: &Layout) -> Result<File, String> {
    fs::create_dir_all(&layout.root).map_err(|e| format!("create runtime: {e}"))?;
    let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(layout.root.join("install.lock")).map_err(|e| format!("open install lock: {e}"))?;
    lock.lock().map_err(|e| format!("lock installation: {e}"))?;
    Ok(lock)
}

/// Called under the install lock. Only complete archives can be reused. The downloader
/// always starts a .part from scratch, even for a hash in the current manifest.
fn prune_download_cache(layout: &Layout, manifest: &Manifest, platform: &str) {
    const GRACE_PERIOD: Duration = Duration::from_secs(30 * 24 * 60 * 60);
    let downloads = layout.downloads();
    for dir in [&layout.root, &layout.root.join("cache"), &downloads] {
        if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir() && !link_like(&meta)) {
            return;
        }
    }
    let installed = EnvJson::read(layout);
    let retained: HashSet<&str> = manifest.components.iter()
        .filter_map(|component| component.entry(platform))
        .flat_map(|entry| &entry.artifacts)
        .flat_map(|artifact| &artifact.sources)
        .filter_map(|source| source.sha256.as_deref())
        .chain(installed.components.values().flat_map(|component| &component.artifacts).map(|artifact| artifact.sha256.as_str()))
        .collect();
    let Ok(entries) = fs::read_dir(downloads) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !is_sha256(name.strip_suffix(".part").unwrap_or(name)) || retained.contains(name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_file() && !link_like(&meta)
            && meta.modified().ok().and_then(|modified| modified.elapsed().ok()).is_some_and(|age| age >= GRACE_PERIOD)
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub fn install_component(layout: &Layout, manifest: &Manifest, component: &Component, platform: &str, fresh: bool) -> Result<(), String> {
    let result = install_inner(layout, manifest, component, platform, fresh);
    env_progress::finish(&component.name);
    if let Err(error) = &result {
        log_line(layout, &format!("install {} {}: FAILED\n{error}", component.name, component.version));
    }
    result.map_err(|e| format!("{}: {e}", component.name))
}

fn install_inner(layout: &Layout, manifest: &Manifest, component: &Component, platform: &str, fresh: bool) -> Result<(), String> {
    let entry = component.entry(platform).ok_or_else(|| format!("not offered on {platform}"))?;
    if component.origin == "bundled" {
        env_scripts::sync(layout)?;
        return record(layout, platform, component, vec![]).and_then(|_| refresh_shims(layout, manifest, platform));
    }
    if let Some(url) = component.unverified_source(platform) {
        return Err(format!("source {url} has no verified sha256 (needsHash), refusing to install"));
    }
    env_progress::set(&component.name, 0.0);
    let version_dir = layout.component_dir(&component.name, &component.version);
    let parent = version_dir.parent().ok_or("bad component path")?.to_path_buf();
    fs::create_dir_all(&parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
    let staging = parent.join(format!(".{}.partial-{}", component.version, std::process::id()));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|e| format!("create staging: {e}"))?;
    let built = build(layout, component, entry, &staging, fresh);
    let records = match built {
        Ok(records) => records,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };
    let _ = fs::remove_dir_all(&version_dir);
    fs::rename(&staging, &version_dir).map_err(|e| format!("install {}: {e}", version_dir.display()))?;
    if let Ok(read) = fs::read_dir(&parent) {
        for sibling in read.flatten() {
            let name = sibling.file_name();
            if !name.to_string_lossy().starts_with('.') && sibling.path() != version_dir {
                let _ = fs::remove_dir_all(sibling.path());
            }
        }
    }
    for required in &entry.required_files {
        let path = layout.resolve(&version_dir, required)?;
        if !path.exists() {
            return Err(format!("missing after install: {}", path.display()));
        }
    }
    record(layout, platform, component, records)?;
    refresh_shims(layout, manifest, platform)
}

fn build(
    layout: &Layout,
    component: &Component,
    entry: &crate::env_manifest::PlatformEntry,
    staging: &std::path::Path,
    fresh: bool,
) -> Result<Vec<InstalledArtifact>, String> {
    let weights: Vec<u64> = entry.artifacts.iter().map(|a| a.sources[0].size.unwrap_or(1 << 20)).collect();
    let total = weights.iter().sum::<u64>().max(1) as f32;
    let mut before = 0u64;
    let mut records = Vec::new();
    for (artifact, weight) in entry.artifacts.iter().zip(&weights) {
        if fresh {
            for source in &artifact.sources {
                if let Some(hash) = &source.sha256 {
                    let _ = fs::remove_file(layout.downloads().join(hash));
                }
            }
        }
        let name = component.name.clone();
        let base = before;
        let fetched = env_download::fetch(layout, artifact, &|done, _| {
            env_progress::set(&name, (base + done.min(*weight)) as f32 / total * 0.9);
        })?;
        let dest = layout.resolve(staging, artifact.extract_to.as_deref().unwrap_or(""))?;
        if artifact.extract_to.as_deref().is_some_and(|t| t.starts_with('@')) {
            let _ = fs::remove_dir_all(&dest);
        }
        env_progress::set(&component.name, (before + weight) as f32 / total * 0.9);
        env_archive::extract(&artifact.archive, &fetched.path, &dest, artifact.strip_components)
            .map_err(|e| format!("{}: {e}", artifact.id))?;
        if let Some(marker) = &artifact.marker {
            fs::write(dest.join(marker), b"").map_err(|e| format!("write marker: {e}"))?;
        }
        records.push(InstalledArtifact { id: artifact.id.clone(), sha256: fetched.sha256, source: fetched.source });
        before += weight;
    }
    Ok(records)
}

fn record(layout: &Layout, platform: &str, component: &Component, artifacts: Vec<InstalledArtifact>) -> Result<(), String> {
    let mut env = EnvJson::read(layout);
    env.schema = 1;
    env.platform = platform.to_string();
    env.components.insert(
        component.name.clone(),
        Installed { version: component.version.clone(), installed_at: now_iso(), artifacts },
    );
    env.write(layout)
}

pub fn refresh_shims(layout: &Layout, manifest: &Manifest, platform: &str) -> Result<(), String> {
    env_shims::refresh(layout, manifest, platform)
}

/// Remove a component's files and its record, so a repair starts clean.
pub fn forget(layout: &Layout, component: &Component) -> Result<(), String> {
    let mut env = EnvJson::read(layout);
    env.components.remove(&component.name);
    env.write(layout)?;
    let dir = layout.components().join(&component.name);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("remove {}: {e}", dir.display()))?;
    }
    Ok(())
}

/// Install what is missing or outdated, in manifest order. A failure does not stop the others.
pub fn ensure(layout: &Layout, manifest: &Manifest, platform: &str) -> Vec<(String, Result<(), String>)> {
    ensure_components(layout, manifest, platform, false)
}

pub fn deferred_until_requested(name: &str) -> bool {
    matches!(name, "libreoffice" | "playwright")
}

pub fn ensure_components(layout: &Layout, manifest: &Manifest, platform: &str, defer_large_components: bool) -> Vec<(String, Result<(), String>)> {
    let _lock = match lock_installation(layout) {
        Ok(lock) => lock,
        Err(error) => return vec![("runtime".into(), Err(error))],
    };
    let env = EnvJson::read(layout);
    let mut results = Vec::new();
    for component in &manifest.components {
        if component.entry(platform).is_none() {
            continue;
        }
        let installed = env.components.get(&component.name);
        if defer_large_components && installed.is_none() && deferred_until_requested(&component.name) {
            continue;
        }
        let current = installed.is_some_and(|i| i.version == component.version);
        let present = component.origin == "bundled" || layout.component_dir(&component.name, &component.version).is_dir();
        if component.origin != "bundled" && current && present {
            continue;
        }
        results.push((component.name.clone(), install_component(layout, manifest, component, platform, false)));
    }
    let _ = refresh_shims(layout, manifest, platform);
    prune_download_cache(layout, manifest, platform);
    results
}

/// Reinstall `name` (or every component with `all`) from the manifest, re-downloading.
pub fn repair(layout: &Layout, manifest: &Manifest, platform: &str, name: &str) -> Vec<(String, Result<(), String>)> {
    let _lock = match lock_installation(layout) {
        Ok(lock) => lock,
        Err(error) => return vec![(name.into(), Err(error))],
    };
    let mut results = Vec::new();
    let wanted: Vec<&Component> = manifest
        .components
        .iter()
        .filter(|c| (name == "all" || c.name == name) && c.entry(platform).is_some())
        .collect();
    if wanted.is_empty() {
        return vec![(name.to_string(), Err(format!("unknown component {name}")))];
    }
    for component in wanted {
        let outcome = forget(layout, component)
            .and_then(|_| install_component(layout, manifest, component, platform, true));
        results.push((component.name.clone(), outcome));
    }
    let _ = refresh_shims(layout, manifest, platform);
    prune_download_cache(layout, manifest, platform);
    results
}

#[cfg(test)]
#[path = "env_install_test.rs"]
mod tests;
