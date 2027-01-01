use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(desktop)]
use std::sync::Mutex;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub owner_id: String,
    pub device_id: String,
    pub session_id: String,
}

impl Context {
    pub fn valid(&self) -> bool {
        [&self.owner_id, &self.device_id, &self.session_id]
            .iter()
            .all(|s| {
                !s.is_empty()
                    && s.len() <= 128
                    && s.chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            })
    }
}

#[derive(Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    #[serde(default)]
    pub file_tools: bool,
    /// `computer-control` only: the Bot may run commands as this system user (TOOLS-V3 §4).
    ///
    /// Absent in an authorization written before this field existed, and `false` is exactly right
    /// for it: a grant never widens silently into shell access.
    #[serde(default)]
    pub terminal: bool,
    /// `computer-control` only: computer use — see and operate the screen (desktop control design §5).
    ///
    /// Its own capability, never implied by `file_tools` or `terminal`. Absent in an authorization
    /// written before this field existed, and `false` is right for it: a grant never widens silently
    /// into desktop control.
    #[serde(default)]
    pub desktop: bool,
    #[serde(default)]
    pub browser: bool,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Grant {
    pub owner_id: String,
    pub device_id: String,
    pub connection_id: String,
    pub root: PathBuf,
    #[serde(default = "folder_scope")]
    pub scope: String,
    #[serde(default = "read_connector")]
    pub connector_id: String,
    #[serde(default)]
    pub capabilities: Capabilities,
    #[serde(default = "initial_revision")]
    pub revision: u64,
}

fn folder_scope() -> String {
    "folder".into()
}
fn read_connector() -> String {
    "local-files".into()
}
fn initial_revision() -> u64 {
    1
}

impl Grant {
    pub fn matches(&self, context: &Context) -> bool {
        self.owner_id == context.owner_id && self.device_id == context.device_id
    }
}

// Local-only preferences travel with their exact grant, never with IPC capabilities.
// Flattening preserves the existing grants array for earlier app versions.
#[derive(Serialize, Deserialize)]
struct StoredGrant {
    #[serde(flatten)]
    grant: Grant,
    #[serde(flatten)]
    browser_profiles: BrowserProfiles,
}

// Keep the original profile map readable by older builds. Only the opaque
// selection token may leave this device. Private windows never persist either.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowserProfiles {
    #[serde(
        rename = "browser_profiles",
        default,
        skip_serializing_if = "HashMap::is_empty"
    )]
    pub ids: HashMap<String, String>,
    #[serde(
        rename = "browser_selection_tokens",
        default,
        skip_serializing_if = "HashMap::is_empty"
    )]
    pub tokens: HashMap<String, String>,
}

pub fn selection_token() -> Result<String, String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| "operation_failed")?;
    Ok(format!("{:032x}", u128::from_le_bytes(bytes)))
}

pub fn valid_selection_token(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl BrowserProfiles {
    fn ensure_tokens(&mut self) -> Result<(), String> {
        self.tokens
            .retain(|key, token| self.ids.contains_key(key) && valid_selection_token(token));
        for key in self.ids.keys() {
            if !self.tokens.contains_key(key) {
                self.tokens.insert(key.clone(), selection_token()?);
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct Store {
    pub browser_profiles: HashMap<(String, u64), BrowserProfiles>,
    pub context: Option<Context>,
    pub grants: Vec<Grant>,
    pub allowed: HashSet<String>,
    pub loaded: bool,
    #[cfg(target_os = "macos")]
    pub pickers: Vec<std::sync::Weak<FolderPicker>>,
    pub running: HashMap<String, (String, std::sync::Arc<std::sync::atomic::AtomicBool>)>,
}

#[cfg(desktop)]
pub type LocalFilesState = Mutex<Store>;

#[cfg(target_os = "macos")]
pub struct FolderPicker {
    request: String,
    connection: String,
    cancelled: std::sync::atomic::AtomicBool,
}

#[cfg(target_os = "macos")]
impl FolderPicker {
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        Ok(())
    }
}

impl Store {
    #[cfg(target_os = "macos")]
    pub fn begin_picker(
        &mut self,
        request: &str,
        connection: &str,
    ) -> std::sync::Arc<FolderPicker> {
        self.pickers.retain(|weak| {
            let Some(old) = weak.upgrade() else {
                return false;
            };
            if old.request == request || old.connection == connection {
                old.cancelled
                    .store(true, std::sync::atomic::Ordering::SeqCst);
                return false;
            }
            true
        });
        let picker = std::sync::Arc::new(FolderPicker {
            request: request.into(),
            connection: connection.into(),
            cancelled: false.into(),
        });
        self.pickers.push(std::sync::Arc::downgrade(&picker));
        picker
    }

    pub fn grant_for(&self, context: &Context, connection_id: &str) -> Result<Grant, String> {
        self.require(context)?;
        if !self.allowed.contains(connection_id) {
            return Err("permission_denied".into());
        }
        self.grants
            .iter()
            .find(|g| g.matches(context) && g.connection_id == connection_id)
            .cloned()
            .ok_or_else(|| "permission_denied".into())
    }
    pub fn cancel_connection(&self, id: Option<&str>) {
        #[cfg(target_os = "macos")]
        for picker in self.pickers.iter().filter_map(std::sync::Weak::upgrade) {
            if id.map_or(true, |id| picker.connection == id) {
                picker
                    .cancelled
                    .store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
        for (connection, flag) in self.running.values() {
            if id.map_or(true, |id| connection == id) {
                flag.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
    pub fn require(&self, context: &Context) -> Result<(), String> {
        if context.valid() && self.context.as_ref() == Some(context) {
            Ok(())
        } else {
            Err("permission_denied".into())
        }
    }

    pub fn activate(&mut self, file: &Path, context: Context) -> Result<(), String> {
        if !context.valid() {
            return Err("permission_denied".into());
        }
        if !self.loaded {
            let mut records: Vec<StoredGrant> = match fs::read(file) {
                Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "read_failed")?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
                Err(_) => return Err("read_failed".into()),
            };
            // Older clients saved only the profile IDs. Generate missing tokens in
            // memory and persist them on the next ordinary grant write.
            for row in &mut records {
                if row.grant.capabilities.browser {
                    row.browser_profiles.ensure_tokens()?;
                }
            }
            for StoredGrant {
                grant,
                browser_profiles,
            } in records
            {
                if grant.capabilities.browser && !browser_profiles.ids.is_empty() {
                    self.browser_profiles.insert(
                        (grant.connection_id.clone(), grant.revision),
                        browser_profiles,
                    );
                }
                self.grants.push(grant);
            }
            self.loaded = true;
        }
        if self.context.as_ref().is_some_and(|old| old != &context) {
            self.end_session(file)?;
        }
        self.context = Some(context.clone());
        Ok(())
    }

    pub fn end_session(&mut self, file: &Path) -> Result<(), String> {
        let context = self.context.clone();
        self.reset();
        let Some(context) = context else {
            return Ok(());
        };
        let mut changed = false;
        for grant in self.grants.iter().filter(|g| g.matches(&context)) {
            changed |= self
                .browser_profiles
                .remove(&(grant.connection_id.clone(), grant.revision))
                .is_some();
        }
        if changed {
            self.persist(file)?;
        }
        Ok(())
    }

    pub fn authorize(&mut self, file: &Path, grant: Grant) -> Result<(), String> {
        let id = &grant.connection_id;
        let old = self.grants.iter().find(|g| &g.connection_id == id);
        if !self.context.as_ref().is_some_and(|c| grant.matches(c))
            || old.is_some_and(|g| {
                g.revision > grant.revision
                    || g.owner_id != grant.owner_id
                    || g.device_id != grant.device_id
            })
        {
            return Err("permission_denied".into());
        }
        // A sibling switch updates the same row by exactly one revision.
        // A gap could hide a revoke/regrant. Never transfer sessions or readiness.
        let carry = old
            .filter(|g| {
                grant.connector_id == "computer-control"
                    && g.connector_id == grant.connector_id
                    && grant.scope == "device"
                    && g.scope == grant.scope
                    && grant.capabilities.browser
                    && g.capabilities.browser
                    && (grant.revision == g.revision
                        || (g.revision.checked_add(1) == Some(grant.revision)
                            && g.capabilities != grant.capabilities))
            })
            .map(|g| g.revision);
        let mut profiles = carry
            .and_then(|r| self.browser_profiles.get(&(id.clone(), r)))
            .cloned();
        if let Some(prefs) = profiles.as_mut().filter(|_| carry != Some(grant.revision)) {
            prefs.tokens.clear();
            prefs.ensure_tokens()?;
        }
        self.cancel_connection(Some(id));
        self.allowed.remove(id);
        let previous = self.grants.clone();
        let previous_profiles = self.browser_profiles.clone();
        self.browser_profiles.retain(|(key, _), _| key != id);
        if let Some(profiles) = profiles {
            self.browser_profiles
                .insert((id.clone(), grant.revision), profiles);
        }
        self.grants.retain(|g| &g.connection_id != id);
        self.grants.push(grant);
        if let Err(error) = self.persist(file) {
            self.grants = previous;
            self.browser_profiles = previous_profiles;
            return Err(error);
        }
        Ok(())
    }

    pub fn apply_ready(&mut self, mut allowed: HashSet<String>, connections: &[serde_json::Value]) {
        // A late pre-switch snapshot cannot grant access or tear down a
        // newer browser grant that was already verified at its exact revision.
        for old in &self.allowed {
            if allowed.contains(old) {
                continue;
            }
            let stale = self.grants.iter().any(|g| {
                g.capabilities.browser
                    && g.connection_id == *old
                    && connections.iter().any(|c| {
                        c["id"] == *old
                            && c["revision"]
                                .as_u64()
                                .is_some_and(|r| r > 0 && r < g.revision)
                    })
            });
            if stale {
                allowed.insert(old.clone());
            } else {
                self.cancel_connection(Some(old));
            }
        }
        self.allowed = allowed;
    }

    pub fn persist(&self, file: &Path) -> Result<(), String> {
        let parent = file.parent().ok_or("read_failed")?;
        fs::create_dir_all(parent).map_err(|_| "read_failed")?;
        let temp = file.with_extension(format!("{}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let result = (|| {
            let mut output = options.open(&temp).map_err(|_| "read_failed")?;
            let records: Vec<_> = self
                .grants
                .iter()
                .map(|grant| StoredGrant {
                    browser_profiles: self
                        .browser_profiles
                        .get(&(grant.connection_id.clone(), grant.revision))
                        .cloned()
                        .unwrap_or_default(),
                    grant: grant.clone(),
                })
                .collect();
            let bytes = serde_json::to_vec(&records).map_err(|_| "read_failed")?;
            output.write_all(&bytes).map_err(|_| "read_failed")?;
            output.sync_all().map_err(|_| "read_failed")?;
            fs::rename(&temp, file).map_err(|_| "read_failed")
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result.map_err(str::to_owned)
    }

    pub fn reset(&mut self) {
        self.cancel_connection(None);
        self.context = None;
        self.allowed.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_sibling_controls_preserves_both_profiles_but_never_old_operations() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("grants.json");
        let context = Context {
            owner_id: "owner".into(),
            device_id: "mac".into(),
            session_id: "s1".into(),
        };
        let mut grant = Grant {
            owner_id: context.owner_id.clone(),
            device_id: context.device_id.clone(),
            connection_id: "control".into(),
            scope: "device".into(),
            connector_id: "computer-control".into(),
            capabilities: Capabilities {
                browser: true,
                ..Default::default()
            },
            revision: 1,
            root: Default::default(),
        };
        let mut store = Store::default();
        store.activate(&path, context.clone()).unwrap();
        store.authorize(&path, grant.clone()).unwrap();
        let id = grant.connection_id.clone();
        let mut profiles = BrowserProfiles {
            ids: HashMap::from([
                ("browserskill_chrome".to_string(), "1234abcd".to_string()),
                ("browserskill_edge".into(), "abcd1234".into()),
            ]),
            ..Default::default()
        };
        store
            .browser_profiles
            .insert((id.clone(), 1), profiles.clone());
        // Upgrade a grants file that predates selection tokens.
        store.persist(&path).unwrap();
        store = Store::default();
        store.activate(&path, context.clone()).unwrap();
        profiles = store.browser_profiles[&(id.clone(), 1)].clone();
        assert_eq!(profiles.tokens.len(), 2);
        for step in 0..6 {
            let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            store
                .running
                .insert("operation".into(), (id.clone(), flag.clone()));
            store.allowed.insert(id.clone());
            match step % 3 {
                0 => grant.capabilities.terminal = step < 3,
                1 => grant.capabilities.desktop = step < 3,
                _ => grant.capabilities.file_tools = step < 3,
            }
            grant.revision += 1;
            store.authorize(&path, grant.clone()).unwrap();
            assert!(flag.load(std::sync::atomic::Ordering::SeqCst));
            assert!(store.grant_for(&context, &id).is_err());
            let mut cold = Store::default();
            cold.activate(&path, context.clone()).unwrap();
            let restored = &cold.browser_profiles[&(id.clone(), grant.revision)];
            assert_eq!(restored.ids, profiles.ids);
            for (name, previous) in &profiles.tokens {
                assert_ne!(restored.tokens[name], *previous);
            }
            profiles = restored.clone();
            assert_eq!(cold.browser_profiles.len(), 1);
            store = cold;
            let stale = [serde_json::json!({"id":id,"revision":grant.revision-1})];
            store.apply_ready(HashSet::new(), &stale);
            assert!(store.allowed.is_empty());
            store.allowed.insert(id.clone());
            store.apply_ready(HashSet::new(), &stale);
            assert!(store.allowed.contains(&id));
            store.apply_ready(HashSet::new(), &[]);
            assert!(store.allowed.is_empty());
        }
        let mut stale = grant.clone();
        stale.revision -= 1;
        assert!(store.authorize(&path, stale).is_err());
        assert_eq!(store.browser_profiles.len(), 1);
        for change in 0..5 {
            let mut altered = grant.clone();
            altered.revision += 1;
            altered.capabilities.terminal = true;
            match change {
                0 => altered.capabilities.browser = false,
                1 => altered.revision += 1,
                2 => altered.scope = "folder".into(),
                3 => altered.connector_id = "local-files".into(),
                _ => altered.connection_id = "other".into(),
            }
            let mut trial = Store::default();
            trial.activate(&path, context.clone()).unwrap();
            trial
                .authorize(&directory.path().join(change.to_string()), altered.clone())
                .unwrap();
            assert!(!trial
                .browser_profiles
                .contains_key(&(altered.connection_id.clone(), altered.revision)));
            if !altered.capabilities.browser {
                altered.capabilities.browser = true;
                altered.revision += 1;
                trial
                    .authorize(&directory.path().join(change.to_string()), altered)
                    .unwrap();
                assert!(trial.browser_profiles.is_empty());
            }
        }
        let mut different_device = grant.clone();
        different_device.device_id = "other".into();
        assert!(store.authorize(&path, different_device).is_err());
        store.end_session(&path).unwrap();
        let mut signed_out = Store::default();
        signed_out.activate(&path, context).unwrap();
        assert!(signed_out.browser_profiles.is_empty());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn picker_cannot_write_after_retry_revoke_or_reset() {
        let mut store = Store::default();
        let first = store.begin_picker("request", "con1");
        let next = store.begin_picker("request", "con2");
        assert!(first.check().is_err());
        store.cancel_connection(Some("con1"));
        assert!(next.check().is_ok());
        store.cancel_connection(Some("con2"));
        assert!(next.check().is_err());
        let third = store.begin_picker("request", "con3");
        store.reset();
        assert!(third.check().is_err());
    }

    #[test]
    fn grants_survive_login_but_only_the_current_account_device_and_session_can_execute() {
        let file = std::env::temp_dir().join(format!("yonder-grants-{}.json", std::process::id()));
        let a = Context {
            owner_id: "mem_a".into(),
            device_id: "dev_a".into(),
            session_id: "ses_a".into(),
        };
        let mut store = Store {
            loaded: true,
            context: Some(a.clone()),
            ..Store::default()
        };
        store.grants.push(Grant {
            owner_id: a.owner_id.clone(),
            device_id: a.device_id.clone(),
            connection_id: "con_a".into(),
            root: std::env::temp_dir(),
            scope: "folder".into(),
            connector_id: "local-files".into(),
            capabilities: Capabilities::default(),
            revision: 1,
        });
        store.persist(&file).unwrap();
        let mut restored = Store::default();
        restored.activate(&file, a.clone()).unwrap();
        assert_eq!(restored.grants.len(), 1);
        restored.allowed.insert("con_a".into());
        assert!(restored.grant_for(&a, "con_a").is_ok());
        assert!(restored
            .grant_for(
                &Context {
                    owner_id: "mem_other".into(),
                    ..a.clone()
                },
                "con_a"
            )
            .is_err());
        assert!(restored
            .grant_for(
                &Context {
                    device_id: "dev_other".into(),
                    ..a.clone()
                },
                "con_a"
            )
            .is_err());
        let b = Context {
            session_id: "ses_new".into(),
            ..a.clone()
        };
        restored.activate(&file, b.clone()).unwrap();
        assert_eq!(restored.grants.len(), 1);
        assert!(restored.require(&a).is_err());
        assert!(restored.grants[0].matches(&b));
        assert!(restored.grant_for(&b, "con_a").is_err());
        restored.allowed.insert("con_a".into());
        assert!(restored.grant_for(&b, "con_a").is_ok());
        let other = Context {
            owner_id: "mem_other".into(),
            ..b.clone()
        };
        restored.activate(&file, other.clone()).unwrap();
        restored.allowed.insert("con_a".into());
        assert!(restored.grant_for(&other, "con_a").is_err());
        restored.reset();
        assert!(restored.require(&b).is_err());
        assert!(restored.grant_for(&b, "con_a").is_err());
        assert!(restored.allowed.is_empty());
        assert!(file.exists());
        fs::remove_file(file).unwrap();
    }
}
