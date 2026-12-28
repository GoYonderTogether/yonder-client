use crate::{
    chatgpt_oauth::{self, Credentials},
    chatgpt_provider_http::Model,
    desktop_credentials::chatgpt_encryption_key,
    device_model::Context,
};
use ring::aead;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, Read, Write},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{AppHandle, Manager};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

pub(crate) type Error = &'static str;
const STORAGE: Error = "storage_error";
const MAX_FILE: u64 = 2 * 1024 * 1024;
const HEADER: &[u8] = b"YONDER-CHATGPT\x01";
pub(crate) const MAX_ACCOUNTS: usize = 16;

#[derive(Default)]
pub struct ProviderState {
    // ponytail: one desktop mutation at a time, including refresh. Use per-account locks if needed.
    pub(crate) mutations: AsyncMutex<()>,
    pub(crate) authorization: AsyncMutex<()>,
    pub(crate) pending: Mutex<Option<(Context, oneshot::Sender<()>)>>,
}

impl ProviderState {
    pub(crate) fn cancel(&self, context: &Context) -> Result<(), Error> {
        let mut pending = self.pending.lock().map_err(|_| STORAGE)?;
        if pending.as_ref().is_some_and(|(owner, _)| owner == context) {
            if let Some((_, cancel)) = pending.take() {
                let _ = cancel.send(());
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderDetails {
    pub(crate) name: String,
    pub(crate) note: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub(crate) name: String,
    pub(crate) note: Option<String>,
    pub(crate) selected_account_id: Option<String>,
    pub(crate) selected_model: Option<String>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Status {
    Connected,
    NeedsReauth,
    UsageLimit,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Account {
    pub(crate) id: String,
    pub(crate) credentials: Credentials,
    pub(crate) status: Status,
    pub(crate) models: Vec<Model>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) model_efforts: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) relay: Option<crate::chatgpt_relay::Grant>,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Provider {
    pub(crate) saved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) proxy: Option<String>,
    pub(crate) host_id: String,
    pub(crate) settings: Settings,
    pub(crate) accounts: Vec<Account>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderView {
    saved: bool,
    #[serde(flatten)]
    settings: Settings,
    accounts: Vec<AccountView>,
}

#[derive(Serialize)]
struct AccountView {
    #[serde(rename = "modelEfforts", skip_serializing_if = "BTreeMap::is_empty")]
    model_efforts: BTreeMap<String, String>,
    #[serde(rename = "botModel", skip_serializing_if = "Option::is_none")]
    bot_model: Option<String>,
    #[serde(rename = "botEndpointId", skip_serializing_if = "Option::is_none")]
    bot_endpoint_id: Option<String>,
    id: String,
    email: Option<String>,
    status: Status,
    models: Vec<Model>,
}

impl From<Provider> for ProviderView {
    fn from(provider: Provider) -> Self {
        Self {
            saved: provider.saved,
            settings: provider.settings,
            accounts: provider
                .accounts
                .into_iter()
                .map(|account| AccountView {
                    bot_endpoint_id: account.approved_model().map(|(grant, _)| grant.endpoint_id.clone()),
                    model_efforts: account.model_efforts,
                    bot_model: account.relay.and_then(|grant| grant.model),
                    id: account.id,
                    email: account.credentials.email,
                    status: account.status,
                    models: account.models,
                })
                .collect(),
        }
    }
}

impl Account {
    fn validate_effort(&self, model: &str, effort: Option<&str>) -> Result<(), Error> {
        let selected = self.models.iter().find(|item| item.id == model).ok_or("model_unavailable")?;
        if effort.is_some_and(|value| !selected.efforts.as_ref()
            .is_some_and(|levels| levels.iter().any(|level| level == value))) {
            return Err("effort_unavailable");
        }
        Ok(())
    }

    pub(crate) fn set_effort(&mut self, model: String, effort: Option<String>) -> Result<(), Error> {
        self.validate_effort(&model, effort.as_deref())?;
        if let Some(value) = effort {
            self.model_efforts.insert(model, value);
        } else {
            self.model_efforts.remove(&model);
        }
        Ok(())
    }

    // An explicit subscription preference wins locally, including on a relayed Bot turn.
    pub(crate) fn resolve_effort(&self, model: &str, requested: Option<&str>) -> Result<Option<String>, Error> {
        let value = self.model_efforts.get(model).map(String::as_str).or(requested);
        self.validate_effort(model, value)?;
        Ok(value.map(str::to_owned))
    }

    pub(crate) fn refresh_models(&mut self, models: Vec<Model>) {
        self.model_efforts.retain(|id, value| models.iter().any(|model| {
            model.id == *id && model.efforts.as_ref().is_some_and(|levels| levels.contains(value))
        }));
        self.models = models;
    }
}

impl Provider {
    // Never send a token issued to another OAuth client to the Codex backend.
    // Keep the local ID and preferences, but require explicit consent to share again.
    fn require_codex_login(&mut self) {
        for account in &mut self.accounts {
            if !account.credentials.is_codex() {
                account.status = Status::NeedsReauth;
                if let Some(grant) = &mut account.relay {
                    grant.model = None;
                }
            }
        }
    }


    pub(crate) fn new() -> Result<Self, Error> {
        Ok(Self {
            // Keep the on-disk field so earlier desktop builds can still read this profile.
            saved: true,
            proxy: None,
            host_id: chatgpt_oauth::new_host_id()?,
            settings: Settings {
                name: "OpenAI".into(),
                note: None,
                selected_account_id: None,
                selected_model: None,
            },
            accounts: Vec::new(),
        })
    }

    // Keep the proxy available during the first OAuth flow without showing a connected provider.
    pub(crate) fn with_proxy(current: Option<Self>, proxy: Option<String>) -> Result<Option<Self>, Error> {
        let mut provider = match current {
            Some(provider) => provider,
            None if proxy.is_none() => return Ok(None),
            None => {
                let mut draft = Self::new()?;
                draft.saved = false;
                draft
            }
        };
        provider.proxy = proxy;
        if !provider.saved && provider.proxy.is_none() && provider.accounts.is_empty() {
            return Ok(None);
        }
        Ok(Some(provider))
    }

    pub(crate) fn account(&self, id: &str) -> Result<&Account, Error> {
        self.accounts
            .iter()
            .find(|account| account.id == id)
            .ok_or("account_not_found")
    }

    pub(crate) fn account_mut(&mut self, id: &str) -> Result<&mut Account, Error> {
        self.accounts
            .iter_mut()
            .find(|account| account.id == id)
            .ok_or("account_not_found")
    }

    /// A registration can be shared by multiple logins. Preserve an existing local ID, but
    /// never replace another subject or workspace just because it has the same OAuth client.
    pub(crate) fn login_id(&self, credentials: &Credentials) -> String {
        if let Some(account) = self.accounts.iter().find(|a| {
            a.credentials.subject == credentials.subject
                && a.credentials.chatgpt_account_id == credentials.chatgpt_account_id
        }) {
            return account.id.clone();
        }
        let identity = format!("{}\0{}\0{}", self.host_id, credentials.subject,
            credentials.chatgpt_account_id.as_deref().unwrap_or_default());
        format!("{:x}", Sha256::digest(identity.as_bytes()))
    }

    pub(crate) fn connect(
        &mut self,
        id: String,
        credentials: Credentials,
        reconnecting: bool,
        details: Option<ProviderDetails>,
    ) -> Result<(), Error> {
        if self.accounts.iter().any(|other| {
            other.id != id
                && other.credentials.subject == credentials.subject
                && other.credentials.chatgpt_account_id == credentials.chatgpt_account_id
        }) {
            return Err("authorization_account_mismatch");
        }
        if let Some(account) = self.accounts.iter_mut().find(|account| account.id == id) {
            let current = &account.credentials;
            let joining_workspace = !current.is_codex()
                && current.chatgpt_account_id.is_none()
                && credentials.is_codex()
                && credentials.chatgpt_account_id.is_some();
            if current.subject != credentials.subject
                || (current.chatgpt_account_id != credentials.chatgpt_account_id && !joining_workspace)
            {
                return Err("authorization_account_mismatch");
            }
            account.credentials = credentials;
            account.status = Status::Connected;
        } else {
            if reconnecting {
                return Err("account_not_found");
            }
            if self.accounts.len() >= MAX_ACCOUNTS {
                return Err("too_many_accounts");
            }
            self.accounts.push(Account {
                id,
                credentials,
                status: Status::Connected,
                models: Vec::new(),
                model_efforts: BTreeMap::new(),
                relay: None,
            });
        }
        if let Some(details) = details {
            self.settings.name = details.name;
            self.settings.note = details.note;
        }
        self.saved = true;
        self.reconcile_selection();
        Ok(())
    }

    pub(crate) fn reconcile_selection(&mut self) {
        let current = self.settings.selected_account_id.as_deref();
        let selected = self
            .accounts
            .iter()
            .find(|account| Some(account.id.as_str()) == current);
        if selected.is_none() {
            self.settings.selected_account_id =
                self.accounts.first().map(|account| account.id.clone());
            self.settings.selected_model = None;
        }
        let Some(id) = self.settings.selected_account_id.as_deref() else {
            return;
        };
        if let Ok(account) = self.account(id) {
            let current = self.settings.selected_model.as_deref();
            if !account
                .models
                .iter()
                .any(|model| Some(model.id.as_str()) == current)
            {
                self.settings.selected_model = account
                    .models
                    .iter()
                    .find(|model| model.id == crate::chatgpt_provider_http::ASTRA)
                    .or_else(|| account.models.first())
                    .map(|model| model.id.clone());
            }
        }
    }
}

pub(crate) struct Storage<'a> {
    context: &'a Context,
    path: PathBuf,
    scope: String,
}

impl<'a> Storage<'a> {
    pub(crate) fn new(app: &AppHandle, context: &'a Context) -> Result<Self, Error> {
        let scope = format!("{}:{}", context.owner_id, context.device_id);
        let id = format!("{:x}", Sha256::digest(scope.as_bytes()));
        let path = app
            .path()
            .app_local_data_dir()
            .map_err(|_| STORAGE)?
            .join("chatgpt-providers")
            .join(format!("{id}.bin"));
        Ok(Self {
            context,
            path,
            scope,
        })
    }

    /// Refresh tokens rotate, so multiple desktop processes must take the same lock.
    pub(crate) fn lock(&self) -> Result<File, Error> {
        fs::create_dir_all(self.path.parent().ok_or(STORAGE)?).map_err(|_| STORAGE)?;
        let file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.path.with_extension("lock"))
            .map_err(|_| STORAGE)?;
        file.try_lock().map_err(|error| match error {
            TryLockError::WouldBlock => "provider_busy",
            TryLockError::Error(_) => STORAGE,
        })?;
        Ok(file)
    }

    pub(crate) fn read(&self) -> Result<Option<Provider>, Error> {
        let file = match File::open(&self.path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(STORAGE),
        };
        let mut bytes = Vec::new();
        file.take(MAX_FILE + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| STORAGE)?;
        if bytes.len() as u64 > MAX_FILE {
            return Err(STORAGE);
        }
        let encrypted = bytes.strip_prefix(HEADER).ok_or(STORAGE)?;
        let (nonce, ciphertext) = encrypted.split_at_checked(aead::NONCE_LEN).ok_or(STORAGE)?;
        let nonce = aead::Nonce::try_assume_unique_for_key(nonce).map_err(|_| STORAGE)?;
        let mut payload = ciphertext.to_vec();
        let plain = self
            .key(false)?
            .open_in_place(nonce, aead::Aad::from(self.scope.as_bytes()), &mut payload)
            .map_err(|_| STORAGE)?;
        let mut provider: Provider = serde_json::from_slice(plain).map_err(|_| STORAGE)?;
        provider.require_codex_login();
        Ok(Some(provider))
    }

    pub(crate) fn write(&self, provider: &Provider) -> Result<(), Error> {
        let mut bytes = serde_json::to_vec(provider).map_err(|_| STORAGE)?;
        if bytes.len() as u64 > MAX_FILE - 64 {
            return Err(STORAGE);
        }
        let mut nonce = [0; aead::NONCE_LEN];
        getrandom::fill(&mut nonce).map_err(|_| STORAGE)?;
        self.key(true)?
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(self.scope.as_bytes()),
                &mut bytes,
            )
            .map_err(|_| STORAGE)?;
        let mut file = tempfile::NamedTempFile::new_in(self.path.parent().ok_or(STORAGE)?)
            .map_err(|_| STORAGE)?;
        file.write_all(HEADER)
            .and_then(|_| file.write_all(&nonce))
            .and_then(|_| file.write_all(&bytes))
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| STORAGE)?;
        file.persist(&self.path).map_err(|_| STORAGE)?;
        Ok(())
    }

    pub(crate) fn remove(&self) -> Result<(), Error> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(STORAGE),
        }
    }

    fn key(&self, create: bool) -> Result<aead::LessSafeKey, Error> {
        let bytes =
            chatgpt_encryption_key(&self.context.owner_id, &self.context.device_id, create)?;
        aead::UnboundKey::new(&aead::AES_256_GCM, &bytes)
            .map(aead::LessSafeKey::new)
            .map_err(|_| STORAGE)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn credentials(access_token: &str) -> Credentials {
        serde_json::from_value(json!({
            "client_id": "registered-client",
            "subject": "oidc-subject",
            "email": "test@example.invalid",
            "id_token": "synthetic-id",
            "access_token": access_token,
            "refresh_token": "synthetic-refresh",
            "expires_at": 1000,
            "scopes": "test"
        }))
        .unwrap()
    }

    #[test]
    fn proxy_survives_first_login_and_clearing_it_preserves_the_account() {
        let proxy = "http://127.0.0.1:8080";
        let draft = Provider::with_proxy(None, Some(proxy.into())).unwrap().unwrap();
        assert!(!draft.saved);
        let mut provider: Provider = serde_json::from_value(serde_json::to_value(&draft).unwrap()).unwrap();
        assert!(Provider::with_proxy(Some(draft), None).unwrap().is_none());
        provider.connect("one".into(), credentials("first"), false, None).unwrap();
        assert!(provider.saved);
        assert_eq!(provider.proxy.as_deref(), Some(proxy));
        let stored = serde_json::to_value(&provider).unwrap();
        let view = serde_json::to_value(ProviderView::from(provider)).unwrap();
        assert!(view.get("proxy").is_none());
        let reset = Provider::with_proxy(Some(serde_json::from_value(stored).unwrap()), None).unwrap();
        let legacy = serde_json::to_value(reset.unwrap()).unwrap();
        assert!(legacy.get("proxy").is_none());
        let reopened: Provider = serde_json::from_value(legacy).unwrap();
        assert_eq!(reopened.proxy, None);
        assert_eq!(reopened.account("one").unwrap().credentials.access_token, "first");
    }

    #[test]
    fn logins_sharing_an_oauth_client_do_not_replace_another_subscription() {
        let mut provider = Provider::new().unwrap();
        let first = credentials("first");
        let mut second = credentials("second");
        second.subject = "other".into();
        let mut workspace = credentials("team");
        workspace.chatgpt_account_id = Some("team".into());
        provider.connect("legacy".into(), first.clone(), false, None).unwrap();
        assert_eq!(provider.login_id(&first), "legacy");
        assert_ne!(provider.login_id(&second), "legacy");
        assert_ne!(provider.login_id(&second), provider.login_id(&workspace));
        assert_eq!(provider.connect("legacy".into(), second.clone(), true, None), Err("authorization_account_mismatch"));
        provider.connect(provider.login_id(&second), second, false, None).unwrap();
        provider.connect(provider.login_id(&workspace), workspace, false, None).unwrap();
        assert_eq!(provider.accounts.len(),3);
        assert_eq!(provider.account("legacy").unwrap().credentials.access_token,"first");
    }

    #[test]
    fn authorization_snapshot_saves_details_and_reauth_keeps_catalog() {
        let mut provider = Provider::new().unwrap();
        let id = "account-one";
        provider
            .connect(
                id.into(),
                credentials("initial-access"),
                false,
                Some(ProviderDetails {
                    name: "OpenAI local".into(),
                    note: Some("Work".into()),
                }),
            )
            .unwrap();

        let snapshot = serde_json::to_vec(&provider).unwrap();
        let mut reopened: Provider = serde_json::from_slice(&snapshot).unwrap();
        assert!(reopened.saved);
        assert_eq!(reopened.settings.name, "OpenAI local");
        assert_eq!(reopened.settings.note.as_deref(), Some("Work"));
        assert_eq!(reopened.settings.selected_account_id.as_deref(), Some(id));
        assert!(reopened.settings.selected_model.is_none());
        assert!(reopened.account(id).unwrap().models.is_empty());

        reopened
            .account_mut(id)
            .unwrap()
            .models
            .push(serde_json::from_value(json!({"id": "model", "label": "Model"})).unwrap());
        reopened.reconcile_selection();
        reopened
            .connect(id.into(), credentials("renewed-access"), true, None)
            .unwrap();
        assert_eq!(
            reopened.account(id).unwrap().credentials.access_token,
            "renewed-access"
        );
        assert_eq!(reopened.account(id).unwrap().models[0].id, "model");
        assert_eq!(reopened.settings.selected_model.as_deref(), Some("model"));
    }

    #[test]
    fn legacy_access_and_bot_grants_require_new_consent_without_losing_preferences() {
        let mut provider = Provider::new().unwrap();
        provider.connect("one".into(), credentials("legacy"), false, None).unwrap();
        let account = provider.account_mut("one").unwrap();
        account.models.push(serde_json::from_value(json!({"id":"gpt","label":"GPT"})).unwrap());
        account.relay = Some(crate::chatgpt_relay::Grant {
            endpoint_id: "old".into(),
            revision: 1,
            model: Some("gpt".into()),
        });
        provider.reconcile_selection();
        provider.require_codex_login();
        assert!(matches!(provider.account("one").unwrap().status, Status::NeedsReauth));
        assert!(provider.approved().next().is_none());

        let mut fresh = credentials("new");
        fresh.client_id = chatgpt_oauth::CODEX_CLIENT_ID.into();
        fresh.chatgpt_account_id = Some("workspace".into());
        provider.connect("one".into(), fresh.clone(), true, None).unwrap();
        provider.require_codex_login();
        assert!(matches!(provider.account("one").unwrap().status, Status::Connected));
        assert!(provider.approved().next().is_none());
        assert_eq!(provider.settings.selected_account_id.as_deref(), Some("one"));
        assert_eq!(provider.settings.selected_model.as_deref(), Some("gpt"));
        fresh.chatgpt_account_id = Some("other".into());
        assert_eq!(provider.connect("one".into(), fresh, true, None), Err("authorization_account_mismatch"));
    }

    #[test]
    fn prefer_listed_astra_without_overriding_a_valid_selection() {
        let mut provider = Provider::new().unwrap();
        provider.connect("one".into(), credentials("test"), false, None).unwrap();
        provider.account_mut("one").unwrap().models = serde_json::from_value(json!([
            {"id":"other","label":"Other"},
            {"id":"gpt-6.3-astra","label":"GPT-6.3-Astra"}
        ])).unwrap();
        provider.reconcile_selection();
        assert_eq!(provider.settings.selected_model.as_deref(), Some("gpt-6.3-astra"));
        provider.settings.selected_model = Some("other".into());
        provider.reconcile_selection();
        assert_eq!(provider.settings.selected_model.as_deref(), Some("other"));
    }

    #[test]
    fn provider_view_only_exports_user_visible_account_fields() {
        let provider: Provider = serde_json::from_value(json!({
            "saved": true,
            "host_id": "native-host-id",
            "settings": {"name": "OpenAI", "selectedAccountId": "account-one"},
            "accounts": [{
                "id": "account-one",
                "credentials": {
                    "client_id": "registered-client",
                    "subject": "oidc-subject",
                    "email": "test@example.invalid",
                    "id_token": "synthetic-id",
                    "access_token": "synthetic-access",
                    "refresh_token": "synthetic-refresh",
                    "expires_at": 1000,
                    "scopes": "test"
                },
                "status": "connected",
                "models": []
            }]
        }))
        .unwrap();
        assert_eq!(
            serde_json::to_value(ProviderView::from(provider)).unwrap(),
            json!({
                "saved": true, "name": "OpenAI", "note": null,
                "selectedAccountId": "account-one", "selectedModel": null,
                "accounts": [{
                    "id": "account-one", "email": "test@example.invalid",
                    "status": "connected", "models": []
                }]
            }),
        );
    }
    #[test]
    fn effort_is_local_to_account_and_model_and_survives_reload() {
        let mut provider = Provider::new().unwrap();
        for id in ["one", "two"] {
            let mut login = credentials(id);
            login.subject = id.into();
            provider.connect(id.into(), login, false, None).unwrap();
            provider.account_mut(id).unwrap().refresh_models(serde_json::from_value(json!([
                {"id":"astra","label":"Astra","efforts":["high","persistent"]},
                {"id":"other","label":"Other","efforts":["high"]}
            ])).unwrap());
        }
        let account = provider.account_mut("one").unwrap();
        assert_eq!(account.set_effort("astra".into(), Some("ultra".into())), Err("effort_unavailable"));
        account.set_effort("astra".into(), Some("persistent".into())).unwrap();
        let mut provider: Provider = serde_json::from_value(serde_json::to_value(provider).unwrap()).unwrap();
        assert_eq!(provider.account("two").unwrap().resolve_effort("astra", None), Ok(None));
        let account = provider.account_mut("one").unwrap();
        assert_eq!(account.resolve_effort("other", None), Ok(None));
        assert_eq!(account.resolve_effort("astra", Some("high")), Ok(Some("persistent".into())));
        assert_eq!(account.resolve_effort("astra", None), Ok(Some("persistent".into())));
        account.set_effort("astra".into(), None).unwrap();
        assert_eq!(account.resolve_effort("astra", Some("high")), Ok(Some("high".into())));
        account.set_effort("astra".into(), Some("persistent".into())).unwrap();
        account.refresh_models(vec![]);
        assert!(account.model_efforts.is_empty());
    }

}
