//! Downloading one artifact: sources in order, SHA-256 checked before anything is kept.
//!
//! A source that fails (network error, bad status, wrong hash) is recorded and the next one is
//! tried; when all fail the error lists every attempt. Downloads do not resume: a failed file is
//! deleted. A verified file stays in `cache/downloads/<sha256>` so a repeated install does not
//! fetch it again. Only `https` is accepted, plus plain `http` to loopback for the tests.

use crate::env_manifest::{is_sha256, Artifact};
use crate::env_paths::Layout;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub struct Fetched {
    pub path: PathBuf,
    pub sha256: String,
    pub source: String,
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 16];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            return Ok(hex(&hasher.finalize()));
        }
        hasher.update(&buffer[..n]);
    }
}

fn allowed(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else { return false };
    match parsed.scheme() {
        "https" => true,
        "http" => matches!(parsed.host_str(), Some("127.0.0.1" | "localhost")),
        _ => false,
    }
}

fn client() -> Result<reqwest::blocking::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(60 * 60))
        .user_agent(concat!("yonder-env/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("http client: {e}"))
}

/// Fetch `artifact` into the cache. `progress(done, total)` reports bytes of the current source.
pub fn fetch(layout: &Layout, artifact: &Artifact, progress: &dyn Fn(u64, Option<u64>)) -> Result<Fetched, String> {
    let dir = layout.downloads();
    std::fs::create_dir_all(&dir).map_err(|e| format!("create cache: {e}"))?;
    let client = client()?;
    let mut attempts = Vec::new();
    for source in &artifact.sources {
        let Some(expected) = source.sha256.as_deref().filter(|h| is_sha256(h) && !source.needs_hash) else {
            return Err(format!("{}: no verified sha256, refusing to install", source.url));
        };
        let cached = dir.join(expected);
        if cached.is_file() && sha256_file(&cached).ok().as_deref() == Some(expected) {
            return Ok(Fetched { path: cached, sha256: expected.to_string(), source: format!("cache ({})", source.url) });
        }
        let part = dir.join(format!("{expected}.part"));
        match download(&client, &source.url, &part, expected, progress) {
            Ok(()) => {
                std::fs::rename(&part, &cached).map_err(|e| format!("cache: {e}"))?;
                return Ok(Fetched { path: cached, sha256: expected.to_string(), source: source.url.clone() });
            }
            Err(error) => attempts.push(format!("{}: {error}", source.url)),
        }
    }
    Err(format!("{}: every source failed\n  {}", artifact.id, attempts.join("\n  ")))
}

fn download(
    client: &reqwest::blocking::Client,
    url: &str,
    part: &Path,
    expected: &str,
    progress: &dyn Fn(u64, Option<u64>),
) -> Result<(), String> {
    if !allowed(url) {
        return Err("url not allowed".into());
    }
    let result = (|| {
        let mut response = client.get(url).send().map_err(|e| format!("request failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status().as_u16()));
        }
        let total = response.content_length();
        let mut file = File::create(part).map_err(|e| format!("write cache: {e}"))?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 1 << 16];
        let mut done = 0u64;
        loop {
            let n = response.read(&mut buffer).map_err(|e| format!("read failed: {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buffer[..n]);
            file.write_all(&buffer[..n]).map_err(|e| format!("write cache: {e}"))?;
            done += n as u64;
            progress(done, total);
        }
        file.flush().map_err(|e| format!("write cache: {e}"))?;
        let actual = hex(&hasher.finalize());
        if actual != expected {
            return Err(format!("sha256 mismatch (got {actual})"));
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(part);
    }
    result
}

#[cfg(test)]
#[path = "env_download_test.rs"]
mod tests;
