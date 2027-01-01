use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{redirect::Policy, Client, RequestBuilder, Url};
use ring::signature::{RsaPublicKeyComponents, RSA_PKCS1_2048_8192_SHA256};
use serde::{de::DeserializeOwned, Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    net::Ipv4Addr,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::{net::TcpListener, time::timeout};

#[path = "chatgpt_oauth_callback.rs"]
mod callback;
use callback::{receive_callback, Callback, CALLBACK};

const ISSUER: &str = "https://auth.openai.com";
const AUTHORIZE: &str = "https://auth.openai.com/oauth/authorize";
const TOKEN: &str = "https://auth.openai.com/oauth/token";
const REVOKE: &str = "https://auth.openai.com/api/accounts/oauth/revoke";
pub(crate) const JWKS: &str = "https://auth.openai.com/.well-known/jwks.json";
// Public identifier for the Codex loopback PKCE grant, not a client secret.
pub(crate) const CODEX_CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";
const PORT: u16 = 1455;
const SCOPES: &str =
    "openid profile email offline_access api.connectors.read api.connectors.invoke";
const FAILED: &str = "authorization_failed";
type Error = &'static str;

// This type is only serialized into the system credential store, never into a Tauri result.
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Credentials {
    pub(crate) client_id: String,
    pub(crate) subject: String,
    /// The ChatGPT workspace this login belongs to; absent for a key that names none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) chatgpt_account_id: Option<String>,
    pub(crate) email: Option<String>,
    pub(crate) id_token: String,
    pub(crate) access_token: String,
    pub(crate) refresh_token: String,
    pub(crate) expires_at: u64,
    pub(crate) earliest_refresh_at: Option<u64>,
    scopes: String,
}

impl Credentials {
    pub(crate) fn is_codex(&self) -> bool {
        self.client_id == CODEX_CLIENT_ID
            && self
                .chatgpt_account_id
                .as_deref()
                .is_some_and(|id| !id.trim().is_empty())
    }

    pub(crate) fn refresh_due(&self, now: u64) -> bool {
        now.saturating_add(60) >= self.expires_at && now >= self.earliest_refresh_at.unwrap_or(0)
    }
}

pub(crate) fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub(crate) fn new_host_id() -> Result<String, Error> {
    Ok(format!("urn:uuid:{}", random_uuid()?))
}

pub(crate) fn random_uuid() -> Result<String, Error> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| FAILED)?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let id = format!("{:032x}", u128::from_be_bytes(bytes));
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &id[..8],
        &id[8..12],
        &id[12..16],
        &id[16..20],
        &id[20..]
    ))
}

fn challenge_secret() -> Result<String, Error> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| FAILED)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub(crate) fn client(proxy: Option<&str>) -> Result<Client, Error> {
    client_builder(proxy)?
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "network_error")
}

pub(crate) fn client_builder(proxy: Option<&str>) -> Result<reqwest::ClientBuilder, Error> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = Client::builder();
    if let Some(address) = proxy {
        crate::chatgpt_proxy::validate(address)?;
        builder = builder
            .no_proxy()
            .proxy(reqwest::Proxy::all(address).map_err(|_| "invalid_proxy")?);
    }
    Ok(builder
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10)))
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    refresh_token: Option<String>,
    id_token: Option<String>,
    token_type: Option<String>,
    expires_in: Option<u64>,
    #[serde(default, deserialize_with = "refresh_time")]
    earliest_refresh_at: Option<u64>,
    scope: Option<String>,
}

fn refresh_time<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<u64>, D::Error> {
    let timestamp = match Value::deserialize(deserializer)? {
        Value::Number(number) => number.as_u64(),
        Value::String(value) => value.parse().ok().or_else(|| {
            use time::{format_description::well_known::Rfc3339, OffsetDateTime};
            let date = OffsetDateTime::parse(&value, &Rfc3339).ok()?;
            u64::try_from(date.unix_timestamp()).ok()
        }),
        _ => None,
    };
    Ok(timestamp.map(|value| {
        if value >= 1_000_000_000_000 {
            value.div_ceil(1000)
        } else {
            value
        }
    }))
}

impl TokenReply {
    fn apply(self, credentials: &mut Credentials) -> Result<(), Error> {
        // Some refresh responses rotate only the access token. An initial exchange
        // still requires a refresh token; never reuse credentials from the old grant.
        let refresh_token = self
            .refresh_token
            .unwrap_or_else(|| credentials.refresh_token.clone());
        if self.access_token.trim().is_empty()
            || refresh_token.trim().is_empty()
            || self
                .token_type
                .as_deref()
                .is_some_and(|t| !t.eq_ignore_ascii_case("bearer"))
        {
            return Err(FAILED);
        }
        // The TLS token endpoint may omit expires_in. Never use access-token
        // claims as an identity: the subject comes from the verified ID token.
        let claims = self
            .access_token
            .split('.')
            .nth(1)
            .and_then(|s| jwt_json::<Value>(s).ok());
        if let Some(id) = claims.as_ref().and_then(workspace) {
            if credentials
                .chatgpt_account_id
                .as_deref()
                .is_some_and(|current| current != id)
            {
                return Err("authorization_account_mismatch");
            }
            credentials.chatgpt_account_id = Some(id.into());
        }
        if !credentials.is_codex() {
            return Err(FAILED);
        }
        let now = unix_now();
        let expires_at = self
            .expires_in
            .map(|secs| now.saturating_add(secs))
            .or_else(|| claims.as_ref()?.get("exp")?.as_u64())
            .unwrap_or_else(|| now.saturating_add(3600));
        if expires_at <= now {
            return Err(FAILED);
        }
        credentials.access_token = self.access_token;
        credentials.refresh_token = refresh_token;
        credentials.expires_at = expires_at;
        credentials.earliest_refresh_at = self.earliest_refresh_at;
        if let Some(scope) = self.scope {
            credentials.scopes = scope;
        }
        Ok(())
    }
}

fn workspace(claims: &Value) -> Option<&str> {
    claims
        .get("chatgpt_account_id")
        .or_else(|| {
            claims
                .get("https://api.openai.com/auth")?
                .get("chatgpt_account_id")
        })?
        .as_str()
        .filter(|id| !id.trim().is_empty())
}

fn post_form(client: &Client, endpoint: &'static str, form: &[(&str, &str)]) -> RequestBuilder {
    let mut encoding = Url::parse(endpoint).expect("fixed OpenAI endpoint URL");
    encoding.query_pairs_mut().extend_pairs(form);
    client
        .post(endpoint)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(encoding.query().unwrap_or_default().to_owned())
}

async fn token_request(
    client: &Client,
    form: &[(&str, &str)],
    refreshing: bool,
) -> Result<TokenReply, Error> {
    let response = post_form(client, TOKEN, form)
        .send()
        .await
        .map_err(|_| "network_error")?;
    let status = response.status();
    let bytes = response.bytes().await.map_err(|_| "network_error")?;
    if status.is_success() {
        return serde_json::from_slice(&bytes).map_err(|_| FAILED);
    }
    let failure = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
    match failure
        .get("error")
        .and_then(Value::as_str)
        .or_else(|| failure.pointer("/error/code").and_then(Value::as_str))
        .or_else(|| failure.get("code").and_then(Value::as_str))
    {
        Some("invalid_grant") if !refreshing => Err("authorization_code_expired"),
        Some(
            "invalid_grant"
            | "invalid_refresh_token"
            | "token_expired"
            | "refresh_token_expired"
            | "refresh_token_invalidated"
            | "refresh_token_reused",
        ) if refreshing => Err("needs_reauth"),
        _ if refreshing && status.as_u16() == 401 => Err("needs_reauth"),
        Some("invalid_client") => Err("authorization_client_invalid"),
        _ if status.is_server_error() || status.as_u16() == 429 => Err("network_error"),
        _ => Err(FAILED),
    }
}

pub(crate) async fn refresh(credentials: &Credentials, client: &Client) -> Result<Credentials, Error> {
    if !credentials.is_codex() || credentials.refresh_token.is_empty() {
        return Err("needs_reauth");
    }
    if unix_now() < credentials.earliest_refresh_at.unwrap_or(0) {
        return Err("refresh_too_early");
    }
    let reply = token_request(
        client,
        &[
            ("grant_type", "refresh_token"),
            ("client_id", &credentials.client_id),
            ("refresh_token", &credentials.refresh_token),
            ("scope", "openid profile email"),
        ],
        true,
    )
    .await?;
    let mut renewed = credentials.clone();
    reply.apply(&mut renewed)?;
    Ok(renewed)
}

pub(crate) async fn revoke(credentials: &Credentials, proxy: Option<&str>) -> Result<(), Error> {
    let client = client(proxy)?;
    for delay in [Duration::ZERO, Duration::from_millis(500)] {
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        match post_form(
            &client,
            REVOKE,
            &[
                ("token", credentials.refresh_token.as_str()),
                ("token_type_hint", "refresh_token"),
                ("client_id", credentials.client_id.as_str()),
            ],
        )
        .send()
        .await
        {
            Ok(response) if response.status() == reqwest::StatusCode::OK => return Ok(()),
            Ok(response) if !response.status().is_server_error() => break,
            _ => {}
        }
    }
    Err("revocation_unconfirmed")
}

// The Codex code exchange binds the callback to a fresh state and PKCE verifier.
// Identity is checked against the signed ID token received directly over TLS.
struct Attempt {
    state: String,
    verifier: String,
    redirect: String,
}

impl Attempt {
    fn authorization_url(&self, previous: Option<&Credentials>) -> Url {
        let mut url = Url::parse(AUTHORIZE).expect("fixed OpenAI authorization URL");
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(self.verifier.as_bytes()));
        let mut query = url.query_pairs_mut();
        query.extend_pairs([
            ("response_type", "code"),
            ("client_id", CODEX_CLIENT_ID),
            ("redirect_uri", &self.redirect),
            ("scope", SCOPES),
            ("state", &self.state),
            ("code_challenge_method", "S256"),
            ("code_challenge", &challenge),
            ("id_token_add_organizations", "true"),
            ("codex_cli_simplified_flow", "true"),
            ("originator", "codex_cli_rs"),
        ]);
        if let Some(email) = previous.and_then(|old| old.email.as_deref()) {
            query.append_pair("login_hint", email);
        }
        drop(query);
        url
    }
}

async fn start_attempt(
    app: &AppHandle,
    previous: Option<&Credentials>,
) -> Result<(Attempt, Callback), Error> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, PORT))
        .await
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AddrInUse {
                "authorization_port_busy"
            } else {
                FAILED
            }
        })?;
    let authority = format!("localhost:{PORT}");
    let attempt = Attempt {
        state: challenge_secret()?,
        verifier: challenge_secret()?,
        redirect: format!("http://{authority}{CALLBACK}"),
    };
    app.opener()
        .open_url(attempt.authorization_url(previous).as_str(), None::<&str>)
        .map_err(|_| "authorization_browser_unavailable")?;
    let callback = timeout(
        Duration::from_secs(180),
        receive_callback(listener, authority, attempt.state.clone()),
    )
    .await
    .map_err(|_| "authorization_timeout")??;
    Ok((attempt, callback))
}

async fn exchange(
    client: &Client,
    attempt: &Attempt,
    callback: &Callback,
) -> Result<TokenReply, Error> {
    token_request(
        client,
        &[
            ("grant_type", "authorization_code"),
            ("client_id", CODEX_CLIENT_ID),
            ("code", &callback.code),
            ("code_verifier", &attempt.verifier),
            ("redirect_uri", &attempt.redirect),
        ],
        false,
    )
    .await
}

pub(crate) async fn authorize(
    app: &AppHandle,
    proxy: Option<&str>,
    previous: Option<&Credentials>,
) -> Result<Credentials, Error> {
    let client = client(proxy)?;
    let (attempt, callback) = start_attempt(app, previous).await?;
    let token = exchange(&client, &attempt, &callback).await?;
    let id_token = token.id_token.as_deref().ok_or(FAILED)?;
    let response = client.get(JWKS).send().await.map_err(|_| "network_error")?;
    if !response.status().is_success() {
        return Err("network_error");
    }
    let keys =
        serde_json::from_slice::<Jwks>(&response.bytes().await.map_err(|_| "network_error")?)
            .map_err(|_| FAILED)?;
    let identity = verify_id_token(id_token, &keys, CODEX_CLIENT_ID, unix_now())?;
    if previous.is_some_and(|record| record.subject != identity.sub) {
        return Err("authorization_account_mismatch");
    }
    let mut credentials = Credentials {
        client_id: CODEX_CLIENT_ID.into(),
        subject: identity.sub,
        chatgpt_account_id: identity
            .chatgpt_account_id
            .or_else(|| identity.auth.and_then(|auth| auth.chatgpt_account_id))
            .filter(|id| !id.is_empty()),
        email: identity.email,
        id_token: id_token.to_owned(),
        access_token: String::new(),
        refresh_token: String::new(),
        expires_at: 0,
        earliest_refresh_at: None,
        scopes: SCOPES.into(),
    };
    token.apply(&mut credentials)?;
    if previous
        .and_then(|old| old.chatgpt_account_id.as_ref())
        .is_some_and(|old| Some(old) != credentials.chatgpt_account_id.as_ref())
    {
        return Err("authorization_account_mismatch");
    }
    Ok(credentials)
}

#[derive(Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Jwk {
    kid: String,
    kty: String,
    alg: Option<String>,
    n: Option<String>,
    e: Option<String>,
}

#[derive(Deserialize)]
struct JwtHeader {
    alg: String,
    kid: String,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

#[derive(Deserialize)]
struct Identity {
    iss: String,
    aud: Audience,
    azp: Option<String>,
    exp: u64,
    nbf: Option<u64>,
    sub: String,
    email: Option<String>,
    chatgpt_account_id: Option<String>,
    /// OpenAI's auth namespace carries the ChatGPT workspace; it is what `chatgpt-account-id` names.
    #[serde(rename = "https://api.openai.com/auth")]
    auth: Option<OpenAiAuth>,
}

#[derive(Debug, Default, serde::Deserialize)]
struct OpenAiAuth {
    #[serde(default)]
    chatgpt_account_id: Option<String>,
}

fn decode_segment(segment: &str) -> Result<Vec<u8>, Error> {
    URL_SAFE_NO_PAD.decode(segment).map_err(|_| FAILED)
}

fn jwt_json<T: DeserializeOwned>(segment: &str) -> Result<T, Error> {
    serde_json::from_slice(&decode_segment(segment)?).map_err(|_| FAILED)
}

fn verify_id_token(
    id_token: &str,
    keys: &Jwks,
    client_id: &str,
    now: u64,
) -> Result<Identity, Error> {
    let (signed, signature) = id_token.rsplit_once('.').ok_or(FAILED)?;
    let (header, claims) = signed.split_once('.').ok_or(FAILED)?;
    let header = jwt_json::<JwtHeader>(header)?;
    if header.alg != "RS256" {
        return Err(FAILED);
    }
    let key = keys
        .keys
        .iter()
        .find(|key| {
            key.kid == header.kid
                && key.kty == "RSA"
                && key.alg.as_deref().is_none_or(|alg| alg == "RS256")
        })
        .ok_or(FAILED)?;
    let n = decode_segment(key.n.as_deref().ok_or(FAILED)?)?;
    let e = decode_segment(key.e.as_deref().ok_or(FAILED)?)?;
    RsaPublicKeyComponents { n: &n, e: &e }
        .verify(
            &RSA_PKCS1_2048_8192_SHA256,
            signed.as_bytes(),
            &decode_segment(signature)?,
        )
        .map_err(|_| FAILED)?;
    let identity = jwt_json::<Identity>(claims)?;
    let audience_matches = match &identity.aud {
        Audience::One(audience) => audience == client_id,
        Audience::Many(audiences) => {
            audiences.iter().any(|audience| audience == client_id)
                && (audiences.len() == 1 || identity.azp.as_deref() == Some(client_id))
        }
    };
    if identity.iss != ISSUER
        || !audience_matches
        || identity.exp <= now
        || identity.nbf.is_some_and(|not_before| not_before > now)
        || identity.azp.as_deref().is_some_and(|azp| azp != client_id)
        || identity.sub.trim().is_empty()
    {
        return Err(FAILED);
    }
    Ok(identity)
}

#[cfg(test)]
#[path = "chatgpt_oauth_tests.rs"]
mod tests;
