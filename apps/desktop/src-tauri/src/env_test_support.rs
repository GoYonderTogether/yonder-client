//! Shared helpers for the env tests: a loopback HTTP server, small real archives, a temp root.

use crate::env_download::hex;
use crate::env_paths::Layout;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

static COUNTER: AtomicUsize = AtomicUsize::new(0);

pub fn temp_layout(name: &str) -> Layout {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let root = std::env::temp_dir().join(format!("yonder-env-{name}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    Layout::new(root)
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// A tiny server on 127.0.0.1: `routes` maps a path to (status, body); counts hits per path.
pub struct Server {
    pub base: String,
    pub hits: Arc<Mutex<BTreeMap<String, usize>>>,
}

pub fn serve(routes: Vec<(&'static str, u16, Vec<u8>)>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let hits = Arc::new(Mutex::new(BTreeMap::new()));
    let seen = hits.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut buffer = [0u8; 4096];
            let n = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..n]).to_string();
            let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
            *seen.lock().unwrap().entry(path.clone()).or_insert(0) += 1;
            let (status, body) = routes
                .iter()
                .find(|(p, _, _)| *p == path)
                .map(|(_, s, b)| (*s, b.clone()))
                .unwrap_or((404, b"not found".to_vec()));
            let head = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
    });
    Server { base, hits }
}

/// A real `.tar.gz` whose entries sit below `top/`.
pub fn tar_gz(top: &str, files: &[(&str, &str, u32)]) -> Vec<u8> {
    let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut builder = tar::Builder::new(encoder);
    for (name, content, mode) in files {
        let mut header = tar::Header::new_gnu();
        header.set_size(content.len() as u64);
        header.set_mode(*mode);
        header.set_cksum();
        builder.append_data(&mut header, format!("{top}/{name}"), content.as_bytes()).unwrap();
    }
    builder.into_inner().unwrap().finish().unwrap()
}

/// A real `.zip` (also used as a wheel).
pub fn zip_bytes(files: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default().unix_permissions(0o755);
    for (name, content) in files {
        writer.start_file(*name, options).unwrap();
        writer.write_all(content.as_bytes()).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

/// A whole fake runtime: a loopback server holding real (tiny) archives, a manifest that points at
/// it, and a temp root. Component names carry `name` so tests can run in parallel in one process
/// (installation progress is global, keyed by component name).
pub struct Fixture {
    pub server: Server,
    pub manifest: crate::env_manifest::Manifest,
    pub layout: Layout,
    pub platform: &'static str,
}

const FAKE_PYTHON: &str = "#!/bin/sh\ncase \"$1\" in\n  -c) echo \"PP=$PYTHONPATH NS=$PYTHONNOUSERSITE\"\n    case \"$2\" in *sleep*) sleep 5;; *fail*) echo boom >&2; exit 3;; esac\n    exit 0;;\nesac\nexit 0\n";

pub fn fixture(name: &str) -> Fixture {
    use serde_json::json;
    let python = tar_gz("cpython", &[("bin/python3", FAKE_PYTHON, 0o755)]);
    let wheel = zip_bytes(&[("docx/__init__.py", "x = 1\n"), ("docx-1.dist-info/METADATA", "Name: docx\n")]);
    let node = tar_gz("node-v1", &[("bin/node", "#!/bin/sh\necho v-test\n", 0o755)]);
    let pkg = tar_gz("package", &[("package.json", "{\"name\":\"pw\"}", 0o644)]);
    let browser = zip_bytes(&[("bin/shell", "#!/bin/sh\n")]);
    let server = serve(vec![
        ("/python.tar.gz", 200, python.clone()),
        ("/wheel.whl", 200, wheel.clone()),
        ("/node.tar.gz", 200, node.clone()),
        ("/pw.tgz", 200, pkg.clone()),
        ("/browser.zip", 200, browser.clone()),
        ("/broken", 500, b"no".to_vec()),
    ]);
    let src = |path: &str, body: &[u8]| {
        json!([
            {"url": format!("{}/broken", server.base), "sha256": sha256_bytes(body)},
            {"url": format!("{}{path}", server.base), "sha256": sha256_bytes(body), "size": body.len()},
        ])
    };
    let manifest = json!({"schema": 1, "components": [
        {"name": format!("{name}-python"), "version": "3.0", "origin": "download",
         "selftest": {"argv": ["python3", "-c", "import sys"]},
         "platforms": {"linux-x64": {
            "artifacts": [{"id": "py", "archive": "tar.gz", "stripComponents": 1, "sources": src("/python.tar.gz", &python)}],
            "shims": [{"name": "python3", "path": "bin/python3"}, {"name": "python", "path": "bin/python3"}]}}},
        {"name": format!("{name}-wheels"), "version": "1.0", "origin": "download", "extends": format!("{name}-python"),
         "shimEnv": {"PYTHONPATH": "{component}/site-packages"},
         "selftest": {"argv": ["python3", "-c", "import docx"]},
         "platforms": {"linux-x64": {"artifacts": [
            {"id": "docx", "archive": "zip", "extractTo": "site-packages", "sources": src("/wheel.whl", &wheel)}],
            "requiredFiles": ["site-packages/docx/__init__.py"]}}},
        {"name": format!("{name}-node"), "version": "1", "origin": "download",
         "selftest": {"argv": ["node", "-v"]},
         "platforms": {"linux-x64": {
            "artifacts": [{"id": "node", "archive": "tar.gz", "stripComponents": 1, "sources": src("/node.tar.gz", &node)}],
            "shims": [{"name": "node", "path": "bin/node"}]}}},
        {"name": format!("{name}-pw"), "version": "9", "origin": "download", "extends": format!("{name}-node"),
         "shimEnv": {"NODE_PATH": "{runtime}/node_modules"},
         "selftest": {"argv": ["node", "-v"]},
         "platforms": {"linux-x64": {"artifacts": [
            {"id": "pw", "archive": "tar.gz", "stripComponents": 1, "extractTo": "@runtime/node_modules/pw", "sources": src("/pw.tgz", &pkg)},
            {"id": "browser", "archive": "zip", "extractTo": "@browsers/chromium_x", "marker": "INSTALLATION_COMPLETE", "sources": src("/browser.zip", &browser)}],
            "requiredFiles": ["@runtime/node_modules/pw/package.json", "@browsers/chromium_x/bin/shell"]}}},
        {"name": format!("{name}-big"), "version": "1", "origin": "download", "selftest": {},
         "platforms": {"linux-x64": {"artifacts": [{"id": "big", "archive": "zip",
            "sources": [{"url": format!("{}/big.zip", server.base), "sha256": null, "needsHash": true}]}]}}}
    ]});
    let manifest = crate::env_manifest::Manifest::parse(&manifest.to_string()).unwrap();
    Fixture { server, manifest, layout: temp_layout(name), platform: "linux-x64" }
}
