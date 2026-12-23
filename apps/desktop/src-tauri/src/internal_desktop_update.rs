// Only the signed desktop build embeds a key. JS gets an opaque ticket, no
// administrator credential, package URL, arbitrary headers or updater IPC.
#[path = "internal_update_policy.rs"]
mod policy;
use super::UpdateMetadata;
use policy::{operation, package_digest};
use reqwest::{
    header::{COOKIE, ORIGIN},
    redirect::Policy,
    Client,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{sync::OnceLock, time::Duration};
use tauri::{plugin::Plugin, Manager, ResourceId, Webview};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

const API: &str = env!("INTERNAL_API_ORIGIN");
const ID: &str = env!("INTERNAL_APP_ID");
const DENIED: &str = "Internal update unavailable";
const MAX_PACKAGE: usize = 512 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

struct Ticket {
    manifest: Value,
    session: [u8; 32],
}
impl tauri::Resource for Ticket {}

// At most one uninstalled package in memory, even across repeated checks.
static DOWNLOAD: Mutex<Option<(ResourceId, Vec<u8>)>> = Mutex::const_new(None);

fn check_origin(webview: &Webview) -> Result<&'static str> {
    let pin = option_env!("TAURI_YONDER_INTERNAL_UPDATER_PUBKEY")
        .filter(|s| !s.is_empty())
        .ok_or(DENIED)?;
    if !crate::env_paths::INTERNAL
        || webview.label() != "main"
        || webview.window().label() != "main"
        || webview.config().identifier != ID
        || ID != crate::env_paths::IDENTIFIER
        || ID != "dev.yonder.desktop.internal.x7fa93f616d0dd8ad"
        || format!("{:x}", Sha256::digest(API))
            != "7fa93f616d0dd8adde6abdd6842e0c1f094c7178f8c73e409531ae8383707ceb"
        || webview.config().plugins.0.contains_key("updater")
    {
        return Err(DENIED.into());
    }
    Ok(pin)
}

fn cookie(webview: &Webview) -> Result<String> {
    let window = webview.get_webview_window("main").ok_or(DENIED)?;
    crate::internal_admin::update_cookie(&window).map_err(|_| DENIED.into())
}

async fn get(url: &str, secret: &str, limit: usize) -> Result<Option<Vec<u8>>> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(if limit == MAX_PACKAGE {
            1800
        } else {
            30
        }))
        .build()
        .map_err(|_| DENIED)?;
    let mut response = client
        .get(url)
        .header(ORIGIN, API)
        .header("X-Yonder-Native", ID)
        .header(COOKIE, secret)
        .send()
        .await
        .map_err(|_| DENIED)?;
    match response.status().as_u16() {
        404 => return Ok(None),
        200 => (),
        _ => return Err(DENIED.into()),
    }
    let length = response
        .content_length()
        .filter(|n| *n > 0 && *n <= limit as u64)
        .ok_or(DENIED)? as usize;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| DENIED)? {
        if chunk.len() > length - bytes.len() {
            return Err(DENIED.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() != length {
        return Err(DENIED.into());
    }
    Ok(Some(bytes))
}

fn restore_signed(
    webview: &Webview,
    pin: &str,
    target: &str,
    endpoint: &str,
    raw: Value,
) -> Result<Option<Update>> {
    // Initialize only the Rust updater state. Registering the plugin's JS commands
    // would allow other windows to replace request headers or install by raw rid.
    static READY: OnceLock<bool> = OnceLock::new();
    if !*READY.get_or_init(|| {
        tauri_plugin_updater::Builder::new()
            .build()
            .initialize(
                webview.app_handle(),
                json!({"pubkey":pin,"requireSignedVersion":true}),
            )
            .is_ok()
    }) {
        return Err(DENIED.into());
    }
    let updater = webview
        .updater_builder()
        .pubkey(pin)
        .target(target)
        .no_proxy()
        .configure_client(|c| c.https_only(true).redirect(Policy::none()))
        .endpoints(vec![endpoint.parse().map_err(|_| DENIED)?])
        .map_err(|_| DENIED)?
        .build()
        .map_err(|_| DENIED)?;
    // restore_update binds the version to the Tauri signature. Never accept a
    // version comparator from the webview or allow a return to another channel.
    let update = updater.restore_update(raw).map_err(|_| DENIED)?;
    if let Some(u) = &update {
        package_digest(u.download_url.as_str(), API, target)?;
        if u.raw_json
            != json!({"version":u.version,"platforms":{(target):{"signature":u.signature,"url":u.download_url.as_str()}}})
        {
            return Err(DENIED.into());
        }
    }
    Ok(update)
}

fn metadata(update: &Update, rid: ResourceId) -> UpdateMetadata {
    UpdateMetadata {
        rid,
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        raw_json: Value::Null,
    }
}

pub(super) async fn restore(
    webview: Webview,
    request: Value,
    expected: String,
    downgrade: bool,
) -> Result<Option<UpdateMetadata>> {
    let pin = check_origin(&webview)?;
    if downgrade {
        return Err(DENIED.into());
    }
    let mut download = DOWNLOAD.lock().await;
    let action = if request.is_null() {
        None
    } else {
        Some(operation(&request)?)
    };
    if let Some(("internalClose", rid)) = action {
        let _ = webview.resources_table().take::<Ticket>(rid);
        if download.as_ref().is_some_and(|(id, _)| *id == rid) {
            *download = None;
        }
        return Ok(None);
    }
    if request.is_null() != expected.is_empty() {
        return Err(DENIED.into());
    }
    let secret = cookie(&webview)?;
    let session: [u8; 32] = Sha256::digest(&secret).into();
    let target = tauri_plugin_updater::target().ok_or(DENIED)?;
    let endpoint = format!("{API}/__test/updates/{target}/latest.json");
    let Some(bytes) = get(&endpoint, &secret, 32768).await? else {
        return if action.is_none() {
            Ok(None)
        } else {
            Err(DENIED.into())
        };
    };
    let raw: Value = serde_json::from_slice(&bytes).map_err(|_| DENIED)?;
    let Some(update) = restore_signed(&webview, pin, &target, &endpoint, raw)? else {
        return if action.is_none() {
            Ok(None)
        } else {
            Err(DENIED.into())
        };
    };
    if cookie(&webview)? != secret {
        return Err(DENIED.into());
    }
    let Some((op, rid)) = action else {
        let rid = webview.resources_table().add(Ticket {
            manifest: update.raw_json.clone(),
            session,
        });
        return Ok(Some(metadata(&update, rid)));
    };
    let ticket = webview
        .resources_table()
        .get::<Ticket>(rid)
        .map_err(|_| DENIED)?;
    if ticket.session != session || ticket.manifest != update.raw_json || update.version != expected
    {
        return Err(DENIED.into());
    }
    if op == "internalDownload" {
        *download = None;
        let url = update.download_url.as_str();
        let digest = package_digest(url, API, &target)?;
        let package = get(url, &secret, MAX_PACKAGE).await?.ok_or(DENIED)?;
        if format!("{:x}", Sha256::digest(&package)) != digest || cookie(&webview)? != secret {
            return Err(DENIED.into());
        }
        update.verify(&package).map_err(|_| DENIED)?;
        *download = Some((rid, package));
        return Ok(Some(metadata(&update, rid)));
    }
    if !download.as_ref().is_some_and(|(id, _)| *id == rid) {
        return Err(DENIED.into());
    }
    let (_, bytes) = download.take().ok_or(DENIED)?;
    webview
        .resources_table()
        .take::<Ticket>(rid)
        .map_err(|_| DENIED)?;
    // install verifies the signature and the signed version again.
    update.install(bytes).map_err(|_| DENIED)?;
    #[cfg(target_os = "macos")]
    webview.app_handle().request_restart();
    Ok(None)
}
