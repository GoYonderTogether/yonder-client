//! `~/.yonder/local-models.json`: the person's own declarative list of local gateways and their
//! models (SPEC §6.1–6.3). Editing it is the whole interface — a 500 ms-debounced watcher reloads
//! it without restarting anything, and a bad file keeps the last good list in service.

use serde::{Deserialize, Serialize};
use std::{
    collections::{hash_map::DefaultHasher, BTreeMap},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// The most endpoints one file may declare; enough for several gateways and wires.
pub const MAX_ENDPOINTS: usize = 32;
/// The most models one endpoint may declare (manually and discovered together).
pub const MAX_MODELS: usize = 100;
const MAX_FILE_BYTES: u64 = 512 * 1024;
const DEBOUNCE: Duration = Duration::from_millis(500);

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Config {
    pub version: u32,
    #[serde(default)]
    pub endpoints: Vec<Endpoint>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Endpoint {
    /// A readable slug or a UUID; a slug becomes a stable UUIDv5 so the same endpoint is one row.
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub base_url: String,
    /// A key read from the process environment or `~/.yonder/local-models.env`. Never uploaded.
    #[serde(default)]
    pub api_key_env: Option<String>,
    /// A key from the system keychain entry the app already stores.
    #[serde(default)]
    pub api_key_keychain: Option<String>,
    /// A key written in the file itself; read only when the file is 0600.
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub discover: bool,
    #[serde(default)]
    pub note: Option<String>,
    /// `seed_only` (default) keeps a note the server already has; `local_override` replaces it.
    #[serde(default)]
    pub note_policy: NotePolicy,
    /// A public address must say so; a loopback or private one needs no flag.
    #[serde(default)]
    pub allow_remote: bool,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub models: Vec<Model>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Model {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub context_length: Option<u64>,
    #[serde(default)]
    pub max_output: Option<u64>,
    #[serde(default)]
    pub efforts: Option<Vec<String>>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum NotePolicy {
    #[default]
    SeedOnly,
    LocalOverride,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Protocol {
    OpenaiChat,
    OpenaiResponses,
    AnthropicMessages,
    GeminiNative,
}

/// What a load produced: the endpoints, or the line an error is on and what is wrong with it.
#[derive(Clone, Debug, PartialEq)]
pub struct Loaded {
    pub endpoints: Vec<Endpoint>,
    /// Set when the file has a key written in it, so the caller knows it must be 0600.
    pub has_inline_key: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum LoadError {
    /// The file is not there yet: not an error, just nothing to load.
    Missing,
    /// A key written in a file other users can read. Refused outright (SPEC AC-26).
    InsecurePermissions,
    /// A schema or value problem, with the line it is on when the parser knows.
    Invalid { line: Option<usize>, message: String },
    TooLarge,
}

impl LoadError {
    /// The one sentence the settings page shows; it names the line when there is one.
    pub fn message(&self) -> String {
        match self {
            Self::Missing => "no local model file yet".into(),
            Self::InsecurePermissions => {
                "insecure_file_permissions: ~/.yonder/local-models.json has a key and is readable by other users; chmod 600 it".into()
            }
            Self::TooLarge => "local-models.json is larger than 512 KB".into(),
            Self::Invalid { line: Some(line), message } => format!("line {line}: {message}"),
            Self::Invalid { line: None, message } => message.clone(),
        }
    }
}

pub fn config_path() -> Option<PathBuf> {
    if crate::env_paths::INTERNAL {
        return Some(crate::env_paths::app_local_data_root()?.join("local-models.json"));
    }
    Some(dirs_home()?.join(".yonder").join("local-models.json"))
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Read and validate the file. A missing file is `Missing`; everything else that is wrong is an
/// error the person can see and fix, never a silent fallback to an empty list.
pub fn load(path: &Path) -> Result<Loaded, LoadError> {
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(LoadError::Missing),
        Err(error) => {
            return Err(LoadError::Invalid {
                line: None,
                message: error.to_string(),
            })
        }
    };
    if metadata.len() > MAX_FILE_BYTES {
        return Err(LoadError::TooLarge);
    }
    let bytes = fs::read(path).map_err(|error| LoadError::Invalid {
        line: None,
        message: error.to_string(),
    })?;
    let config: Config = serde_json::from_slice(&bytes).map_err(|error| LoadError::Invalid {
        line: Some(error.line()),
        message: error.to_string(),
    })?;
    validate(&config, path)?;
    Ok(Loaded {
        has_inline_key: config.endpoints.iter().any(|endpoint| endpoint.api_key.is_some()),
        endpoints: config.endpoints,
    })
}

fn validate(config: &Config, path: &Path) -> Result<(), LoadError> {
    let invalid = |message: &str| LoadError::Invalid {
        line: None,
        message: message.to_string(),
    };
    if config.version != 1 {
        return Err(invalid("version must be 1"));
    }
    if config.endpoints.len() > MAX_ENDPOINTS {
        return Err(invalid(&format!("at most {MAX_ENDPOINTS} endpoints")));
    }
    let mut ids = std::collections::HashSet::new();
    for endpoint in &config.endpoints {
        if !slug(&endpoint.id) && !uuid4(&endpoint.id) {
            return Err(invalid(&format!("endpoint id {:?} must be a slug or a UUID", endpoint.id)));
        }
        if !ids.insert(endpoint.id.to_lowercase()) {
            return Err(invalid(&format!("endpoint id {:?} is declared twice", endpoint.id)));
        }
        if endpoint.name.trim().is_empty() || endpoint.name.chars().count() > 100 {
            return Err(invalid(&format!("endpoint {:?} needs a name of at most 100 characters", endpoint.id)));
        }
        if endpoint.models.len() > MAX_MODELS {
            return Err(invalid(&format!("endpoint {:?} declares more than {MAX_MODELS} models", endpoint.id)));
        }
        base_url(&endpoint.base_url, endpoint.allow_remote).map_err(|reason| invalid(&format!("endpoint {:?}: {reason}", endpoint.id)))?;
        if !endpoint.headers.is_empty() && crate::device_model_http::validate_headers(&endpoint.headers).is_err() {
            return Err(invalid(&format!("endpoint {:?} has invalid custom headers", endpoint.id)));
        }
        if endpoint.api_key.is_some() {
            // A key in a file other users can read is refused before it is ever loaded.
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = fs::metadata(path).map(|meta| meta.permissions().mode()).unwrap_or(0o644);
                if mode & 0o077 != 0 {
                    return Err(LoadError::InsecurePermissions);
                }
            }
        }
        for model in &endpoint.models {
            if model.id.trim().is_empty() || model.id.chars().count() > 200 || model.id.chars().any(char::is_whitespace) {
                return Err(invalid(&format!("endpoint {:?} has an invalid model id", endpoint.id)));
            }
            if let Some(efforts) = &model.efforts {
                if efforts.iter().any(|level| !["off", "low", "medium", "high", "max"].contains(&level.as_str())) {
                    return Err(invalid(&format!("model {:?} declares an unknown effort", model.id)));
                }
            }
        }
    }
    Ok(())
}

/// The base URL a local endpoint may name: loopback or a private network by default, a public one
/// only with `allowRemote`. Credentials, a query and a fragment are never part of it.
pub fn base_url(value: &str, allow_remote: bool) -> Result<String, &'static str> {
    let trimmed = value.trim().trim_end_matches('/');
    if trimmed.len() > 256 {
        return Err("the address is longer than 256 characters");
    }
    let rest = trimmed
        .strip_prefix("http://")
        .or_else(|| trimmed.strip_prefix("https://"))
        .ok_or("the address must start with http:// or https://")?;
    if rest.is_empty() || rest.contains('@') || rest.contains('?') || rest.contains('#') {
        return Err("the address must not carry a user, password, query or fragment");
    }
    let host = rest.split('/').next().unwrap_or_default();
    let host = host.strip_prefix('[').and_then(|tail| tail.split(']').next()).unwrap_or(host);
    let host = host.split(':').next().unwrap_or_default().to_lowercase();
    if host.is_empty() {
        return Err("the address has no host");
    }
    let private = host == "localhost"
        || host == "::1"
        || host.ends_with(".local")
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || private_172(&host);
    if !private && !allow_remote {
        return Err("a public address needs \"allowRemote\": true");
    }
    Ok(trimmed.to_string())
}

fn private_172(host: &str) -> bool {
    host.strip_prefix("172.")
        .and_then(|rest| rest.split('.').next())
        .and_then(|second| second.parse::<u8>().ok())
        .is_some_and(|second| (16..=31).contains(&second))
}

pub fn slug(value: &str) -> bool {
    let bytes = value.as_bytes();
    if !(2..=64).contains(&bytes.len()) {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'_' | b'-'))
}

/// Any RFC 4122 UUID (version 4 or 5): a slug becomes a v5, an endpoint may be written as either.
pub(crate) fn uuid4(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            14 => matches!(*byte, b'4' | b'5'),
            19 => matches!(*byte, b'8' | b'9' | b'a' | b'b'),
            _ => byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase(),
        })
}

/// A deterministic UUIDv5 for a slug, so the same slug on the same machine is always one endpoint
/// and one server row — never a duplicate after a reinstall (SPEC §6.2).
pub fn endpoint_uuid(owner_id: &str, device_id: &str, slug_value: &str) -> String {
    // RFC 4122 name-based UUID: SHA-1 over the namespace and the name, with the version and variant
    // bits set. The namespace is the app's own fixed UUID.
    const NAMESPACE: [u8; 16] = [
        0x6f, 0x1e, 0x5c, 0x9a, 0x2b, 0x7d, 0x4c, 0x3e, 0x9f, 0x11, 0x8a, 0x52, 0x0d, 0x4b, 0x6e, 0x31,
    ];
    let mut hasher = Sha1::new();
    hasher.update(&NAMESPACE);
    hasher.update(format!("{owner_id}/{device_id}/{slug_value}").as_bytes());
    let digest = hasher.finish();
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// A small SHA-1, enough for a name-based UUID; `sha1` would be a dependency for 40 lines.
struct Sha1 {
    state: [u32; 5],
    buffer: Vec<u8>,
    length: u64,
}

impl Sha1 {
    fn new() -> Self {
        Self {
            state: [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0],
            buffer: Vec::new(),
            length: 0,
        }
    }

    fn update(&mut self, bytes: &[u8]) {
        self.length += bytes.len() as u64;
        self.buffer.extend_from_slice(bytes);
        while self.buffer.len() >= 64 {
            let block: Vec<u8> = self.buffer.drain(..64).collect();
            self.block(&block);
        }
    }

    fn finish(mut self) -> [u8; 20] {
        let bits = self.length * 8;
        self.update(&[0x80]);
        while self.buffer.len() % 64 != 56 {
            self.update(&[0]);
        }
        self.update(&bits.to_be_bytes());
        let mut out = [0_u8; 20];
        for (index, word) in self.state.iter().enumerate() {
            out[index * 4..index * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }

    fn block(&mut self, block: &[u8]) {
        let mut words = [0_u32; 80];
        for index in 0..16 {
            words[index] = u32::from_be_bytes([
                block[index * 4],
                block[index * 4 + 1],
                block[index * 4 + 2],
                block[index * 4 + 3],
            ]);
        }
        for index in 16..80 {
            words[index] = (words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = self.state;
        for (index, word) in words.iter().enumerate() {
            let (f, k) = match index {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*word);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        for (slot, value) in self.state.iter_mut().zip([a, b, c, d, e]) {
            *slot = slot.wrapping_add(value);
        }
    }
}

/// A fingerprint of the file's bytes and modification time, so the watcher reloads only on a real
/// change and a debounce window does not reload twice.
pub fn fingerprint(path: &Path) -> Option<(u64, Option<SystemTime>)> {
    let metadata = fs::metadata(path).ok()?;
    let mut hasher = DefaultHasher::new();
    fs::read(path).ok()?.hash(&mut hasher);
    Some((hasher.finish(), metadata.modified().ok()))
}

pub const DEBOUNCE_WINDOW: Duration = DEBOUNCE;
