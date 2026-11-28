use super::*;
use crate::env_manifest::{Artifact, Source};
use crate::env_test_support::{serve, sha256_bytes, temp_layout};

fn artifact(sources: Vec<(String, Option<String>)>) -> Artifact {
    Artifact {
        id: "pkg".into(),
        archive: "zip".into(),
        extract_to: None,
        strip_components: 0,
        marker: None,
        sources: sources
            .into_iter()
            .map(|(url, sha256)| Source { needs_hash: sha256.is_none(), url, sha256, size: None })
            .collect(),
    }
}

#[test]
fn a_good_download_is_verified_and_cached() {
    let body = b"payload-one".to_vec();
    let server = serve(vec![("/a", 200, body.clone())]);
    let layout = temp_layout("dl-good");
    let hash = sha256_bytes(&body);
    let art = artifact(vec![(format!("{}/a", server.base), Some(hash.clone()))]);
    let got = fetch(&layout, &art, &|_, _| {}).unwrap();
    assert_eq!(got.sha256, hash);
    assert_eq!(std::fs::read(&got.path).unwrap(), body);
    // A second fetch comes from the cache: the server sees one request only.
    let again = fetch(&layout, &art, &|_, _| {}).unwrap();
    assert!(again.source.starts_with("cache"));
    assert_eq!(server.hits.lock().unwrap()["/a"], 1);
}

#[test]
fn it_falls_back_through_failing_sources_in_order() {
    let body = b"the real bytes".to_vec();
    let hash = sha256_bytes(&body);
    let server = serve(vec![
        ("/dead", 500, b"oops".to_vec()),
        ("/tampered", 200, b"other bytes".to_vec()),
        ("/ok", 200, body.clone()),
    ]);
    let layout = temp_layout("dl-fallback");
    let art = artifact(vec![
        (format!("{}/dead", server.base), Some(hash.clone())),
        (format!("{}/missing", server.base), Some(hash.clone())),
        (format!("{}/tampered", server.base), Some(hash.clone())),
        (format!("{}/ok", server.base), Some(hash.clone())),
    ]);
    let got = fetch(&layout, &art, &|_, _| {}).unwrap();
    assert!(got.source.ends_with("/ok"));
    assert_eq!(std::fs::read(&got.path).unwrap(), body);
    let hits = server.hits.lock().unwrap();
    assert_eq!((hits["/dead"], hits["/missing"], hits["/tampered"], hits["/ok"]), (1, 1, 1, 1));
    // No partial file is left behind by the tampered source.
    let leftovers: Vec<_> = std::fs::read_dir(layout.downloads()).unwrap().flatten().collect();
    assert_eq!(leftovers.len(), 1);
}

#[test]
fn when_every_source_fails_the_error_lists_each_attempt() {
    let server = serve(vec![("/bad", 200, b"wrong".to_vec())]);
    let layout = temp_layout("dl-fail");
    let hash = sha256_bytes(b"expected");
    let art = artifact(vec![
        (format!("{}/bad", server.base), Some(hash.clone())),
        (format!("{}/gone", server.base), Some(hash)),
    ]);
    let error = fetch(&layout, &art, &|_, _| {}).err().unwrap();
    assert!(error.contains("every source failed"), "{error}");
    assert!(error.contains("sha256 mismatch"), "{error}");
    assert!(error.contains("HTTP 404"), "{error}");
}

#[test]
fn a_source_without_a_hash_is_refused_not_skipped() {
    let server = serve(vec![("/a", 200, b"x".to_vec())]);
    let layout = temp_layout("dl-nohash");
    let art = artifact(vec![(format!("{}/a", server.base), None)]);
    let error = fetch(&layout, &art, &|_, _| {}).err().unwrap();
    assert!(error.contains("refusing to install"), "{error}");
    assert!(server.hits.lock().unwrap().is_empty());
}

#[test]
fn plain_http_is_only_allowed_to_loopback() {
    assert!(allowed("https://mirrors.aliyun.com/x"));
    assert!(allowed("http://127.0.0.1:1/x"));
    assert!(!allowed("http://example.com/x"));
    assert!(!allowed("file:///etc/passwd"));
}
