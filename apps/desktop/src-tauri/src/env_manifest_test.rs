use super::*;

#[test]
fn embedded_manifest_parses_and_covers_every_platform() {
    let manifest = Manifest::embedded();
    for name in ["python", "pywheels", "node", "playwright", "libreoffice", "artifact-scripts"] {
        assert!(manifest.component(name).is_some(), "{name} missing");
    }
    for name in ["python", "pywheels", "node", "playwright", "libreoffice"] {
        let component = manifest.component(name).unwrap();
        for platform in ["darwin-arm64", "darwin-x64", "windows-x64", "linux-x64"] {
            let entry = component.entry(platform).unwrap_or_else(|| panic!("{name} {platform}"));
            assert!(!entry.artifacts.is_empty());
            for artifact in &entry.artifacts {
                assert!(artifact.sources.len() >= 2, "{name} {platform} {} needs a fallback", artifact.id);
                for source in &artifact.sources {
                    assert!(source.url.starts_with("https://"));
                    assert!(is_sha256(source.sha256.as_deref().unwrap_or("")));
                }
            }
        }
        assert!(component.unverified_source("darwin-arm64").is_none());
    }
}

#[test]
fn sources_of_one_artifact_agree_on_the_hash() {
    let manifest = Manifest::embedded();
    for component in &manifest.components {
        for entry in component.platforms.values() {
            for artifact in &entry.artifacts {
                let first = &artifact.sources[0].sha256;
                assert!(artifact.sources.iter().all(|s| &s.sha256 == first), "{}", artifact.id);
            }
        }
    }
}

#[test]
fn a_source_without_a_hash_blocks_the_component() {
    let text = r#"{"schema":1,"components":[{"name":"big","version":"1","origin":"download",
      "selftest":{"argv":["x"]},"platforms":{"linux-x64":{"artifacts":[{"id":"a","archive":"zip",
      "sources":[{"url":"https://example.com/a.zip","sha256":null,"needsHash":true}]}]}}}]}"#;
    let manifest = Manifest::parse(text).unwrap();
    let component = manifest.component("big").unwrap();
    assert_eq!(component.unverified_source("linux-x64").as_deref(), Some("https://example.com/a.zip"));
}

#[test]
fn a_malformed_hash_or_archive_is_rejected() {
    let bad_hash = r#"{"schema":1,"components":[{"name":"c","version":"1","origin":"download",
      "selftest":{},"platforms":{"any":{"artifacts":[{"id":"a","archive":"zip",
      "sources":[{"url":"u","sha256":"abc"}]}]}}}]}"#;
    assert!(Manifest::parse(bad_hash).unwrap_err().contains("bad sha256"));
    let bad_archive = bad_hash.replace("\"zip\"", "\"rar\"");
    assert!(Manifest::parse(&bad_archive).unwrap_err().contains("archive"));
    assert!(Manifest::parse(r#"{"schema":2,"components":[]}"#).is_err());
}
