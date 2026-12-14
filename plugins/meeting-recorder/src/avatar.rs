// The mobile WebView can display public Yonder images but cannot read CDN pixels.
// Grant only a recording-scoped read of a content-addressed public avatar.
use tauri::{AppHandle, Runtime, WebviewWindow};

const UNAVAILABLE: &str = "meeting_avatar_unavailable";
#[cfg(any(test, target_os = "ios", target_os = "android"))]
const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[cfg(any(test, target_os = "ios", target_os = "android"))]
fn avatar_hash(path: &str) -> Option<&str> {
    let relative = path
        .strip_prefix("/files/avatars/")
        .or_else(|| path.strip_prefix("/avatars/"))?;
    let (account, file) = relative.split_once('/')?;
    crate::model::valid_key(account).ok()?;
    let (hash, ext) = file.split_once('.')?;
    (hash.len() == 16
        && hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        && matches!(ext, "png" | "jpg" | "webp"))
    .then_some(hash)
}

#[cfg(any(test, target_os = "ios", target_os = "android"))]
fn downloaded_avatar(path: &str) -> Result<Vec<u8>, ()> {
    use std::time::Duration;
    let hash = avatar_hash(path).ok_or(())?;
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5));
    #[cfg(target_os = "android")]
    let builder = builder.tls_backend_preconfigured(
        rustls::ClientConfig::builder()
            .with_root_certificates(rustls::RootCertStore::from_iter(
                webpki_roots::TLS_SERVER_ROOTS.iter().cloned(),
            ))
            .with_no_client_auth(),
    );
    let response = builder
        .build()
        .map_err(|_| ())?
        .get(format!("https://cdn.yonder.zethai.cn{path}"))
        .send()
        .map_err(|_| ())?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|len| len > MAX_BYTES)
    {
        return Err(());
    }
    checked_image(response, hash)
}

#[cfg(any(test, target_os = "ios", target_os = "android"))]
fn checked_image(reader: impl std::io::Read, hash: &str) -> Result<Vec<u8>, ()> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut bytes = Vec::new();
    reader
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    let image = bytes.starts_with(b"\xff\xd8\xff")
        || bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"));
    if !image
        || bytes.len() as u64 > MAX_BYTES
        || !format!("{:x}", Sha256::digest(&bytes)).starts_with(hash)
    {
        return Err(());
    }
    Ok(bytes)
}

#[tauri::command]
pub(crate) async fn read_avatar<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    owner_id: String,
    recording_id: String,
    conversation_id: String,
    avatar_path: String,
) -> Result<tauri::ipc::Response, String> {
    super::main_window(&window)?;
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        crate::model::valid_key(&owner_id)?;
        crate::model::valid_key(&recording_id)?;
        crate::model::valid_key(&conversation_id)?;
        let check = || -> Result<(), String> {
            let state: crate::RecorderState =
                super::mobile(&app, "getState", serde_json::json!({"ownerId":owner_id}))?;
            if state.active_id.as_deref() == Some(recording_id.as_str())
                && state.recordings.iter().any(|item| {
                    item.id == recording_id
                        && item.owner_id == owner_id
                        && item.conversation_id.as_deref() == Some(conversation_id.as_str())
                        && item.backup.is_none()
                })
            {
                Ok(())
            } else {
                Err(UNAVAILABLE.into())
            }
        };
        check()?;
        let bytes = tauri::async_runtime::spawn_blocking(move || downloaded_avatar(&avatar_path))
            .await
            .map_err(|_| UNAVAILABLE)?
            .map_err(|_| UNAVAILABLE)?;
        check()?;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    {
        let _ = (app, owner_id, recording_id, conversation_id, avatar_path);
        Err(UNAVAILABLE.into())
    }
}

#[test]
fn response_must_be_an_image_with_the_requested_hash_and_size() {
    use sha2::{Digest, Sha256};
    let hash = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes))[..16].to_owned();
    let jpeg = b"\xff\xd8\xff\x01\xff\xd9".as_slice();
    assert_eq!(checked_image(jpeg, &hash(jpeg)).unwrap(), jpeg);
    assert!(checked_image(jpeg, &hash(b"another")).is_err());
    assert!(checked_image(b"<svg/>".as_slice(), &hash(b"<svg/>")).is_err());
    let mut oversized = jpeg.to_vec();
    oversized.resize(MAX_BYTES as usize + 1, 0);
    assert!(checked_image(oversized.as_slice(), &hash(&oversized)).is_err());
}

#[test]
fn only_content_addressed_avatar_paths_without_query_or_host_are_allowed() {
    for path in [
        "/files/avatars/owner/0123456789abcdef.png",
        "/avatars/account_1/0123456789abcdef.jpg",
    ] {
        assert_eq!(avatar_hash(path), Some("0123456789abcdef"));
    }
    for bad in [
        "https://host/avatars/id/0123456789abcdef.png",
        "/avatars/../0123456789abcdef.png",
        "/avatars/%2f/0123456789abcdef.png",
        "/avatars/id/0123456789abcdef.png?token=secret",
        "/avatars/id/0123456789abcdef.svg",
        "/avatars/id/0123456789abcdef.jpg/extra",
    ] {
        assert!(downloaded_avatar(bad).is_err());
    }
}
