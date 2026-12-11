use crate::local_model_config::{base_url, endpoint_uuid, load, uuid4, LoadError};
use std::fs;
use tempfile::tempdir;

fn write(dir: &std::path::Path, body: &str) -> std::path::PathBuf {
    let path = dir.join("local-models.json");
    fs::write(&path, body).unwrap();
    path
}

#[test]
fn loads_a_valid_file_and_reports_a_slug_as_a_stable_uuid() {
    let dir = tempdir().unwrap();
    let path = write(
        dir.path(),
        r#"{"version":1,"endpoints":[{"id":"cc-switch","name":"CC Switch","protocol":"anthropic-messages","baseUrl":"http://127.0.0.1:15721","note":"Daytime","models":[{"id":"opus","efforts":["low","high"],"note":"Architecture"}]}]}"#,
    );
    let loaded = load(&path).unwrap();
    assert_eq!(loaded.endpoints.len(), 1);
    assert!(!loaded.has_inline_key);
    let first = endpoint_uuid("acc", "dev", "cc-switch");
    let second = endpoint_uuid("acc", "dev", "cc-switch");
    assert_eq!(first, second);
    assert_ne!(first, endpoint_uuid("acc", "other", "cc-switch"));
    assert!(uuid4(&first), "a slug maps to a v5 UUID");
}

#[test]
fn a_broken_file_names_its_line_and_never_loads() {
    let dir = tempdir().unwrap();
    let path = write(dir.path(), "{\n  \"version\": 1,\n  \"endpoints\": [ {, }\n ]\n}");
    let error = load(&path).unwrap_err();
    assert!(matches!(error, LoadError::Invalid { line: Some(3), .. }), "{error:?}");
    assert!(error.message().starts_with("line 3:"));
}

#[test]
fn an_unknown_protocol_or_effort_is_refused() {
    let dir = tempdir().unwrap();
    let path = write(
        dir.path(),
        r#"{"version":1,"endpoints":[{"id":"aa","name":"A","protocol":"openai-chat","baseUrl":"http://127.0.0.1:1","models":[{"id":"m","efforts":["huge"]}]}]}"#,
    );
    assert!(matches!(load(&path).unwrap_err(), LoadError::Invalid { .. }));
}

#[test]
fn a_public_address_needs_allow_remote_and_private_ones_do_not() {
    assert!(base_url("http://127.0.0.1:15721", false).is_ok());
    assert!(base_url("http://localhost:11434", false).is_ok());
    assert!(base_url("http://192.168.1.20:8080", false).is_ok());
    assert!(base_url("http://172.20.0.2:8080", false).is_ok());
    assert!(base_url("http://10.0.0.5", false).is_ok());
    assert!(base_url("https://gateway.example.com", false).is_err());
    assert!(base_url("https://gateway.example.com", true).is_ok());
    assert!(base_url("http://user:pass@127.0.0.1", false).is_err());
    assert!(base_url("ftp://127.0.0.1", false).is_err());
}

#[cfg(unix)]
#[test]
fn a_key_in_a_world_readable_file_is_refused() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempdir().unwrap();
    let path = write(
        dir.path(),
        r#"{"version":1,"endpoints":[{"id":"aa","name":"A","protocol":"openai-chat","baseUrl":"http://127.0.0.1:1","apiKey":"sk-local","models":[]}]}"#,
    );
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(load(&path).unwrap_err(), LoadError::InsecurePermissions);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert!(load(&path).unwrap().has_inline_key);
}

#[test]
fn more_than_thirty_two_endpoints_is_refused() {
    let dir = tempdir().unwrap();
    let endpoints: Vec<String> = (0..33)
        .map(|index| format!(r#"{{"id":"e{index}","name":"E","protocol":"openai-chat","baseUrl":"http://127.0.0.1:1","models":[]}}"#))
        .collect();
    let path = write(dir.path(), &format!(r#"{{"version":1,"endpoints":[{}]}}"#, endpoints.join(",")));
    assert!(load(&path).unwrap_err().message().contains("32"));
}
