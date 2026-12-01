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
    draft: Mutex<Option<(Context, Provider)>>,
}

impl ProviderState {
    pub(crate) fn clear_draft(&self) {
        if let Ok(mut draft) = self.draft.lock() {
            draft.take();
        }
    }

    pub(crate) fn cancel(&self, context: &Context) -> Result<(), Error> {
        let mut pending = self.pending.lock().map_err(|_| STORAGE)?;
        if pending.as_ref().is_some_and(|(owner, _)| owner == context) {
            if let Some((_, cancel)) = pending.take() {
                let _ = cancel.send(());
            }
        }
        Ok(())
    }

    pub(crate) fn load(
        &self,
        store: &Storage<'_>,
        context: &Context,
    ) -> Result<Option<Provider>, Error> {
        if let Some(provider) = store.read()? {
            return Ok(Some(provider));
        }
        let draft = self.draft.lock().map_err(|_| STORAGE)?;
        Ok(draft
            .as_ref()
            .filter(|(owner, _)| owner == context)
            .map(|(_, provider)| provider.clone()))
    }

    pub(crate) fn write(
        &self,
        store: &Storage<'_>,
        context: &Context,
        provider: &Provider,
    ) -> Result<(), Error> {
        if provider.saved {
            store.write(provider)?;
            self.clear_draft();
        } else {
            *self.draft.lock().map_err(|_| STORAGE)? = Some((context.clone(), provider.clone()));
        }
        Ok(())
    }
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
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Provider {
    pub(crate) saved: bool,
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
                    id: account.id,
                    email: account.credentials.email,
                    status: account.status,
                    models: account.models,
                })
                .collect(),
        }
    }
}

impl Provider {
    pub(crate) fn new() -> Result<Self, Error> {
        Ok(Self {
            saved: false,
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
                self.settings.selected_model = account.models.first().map(|model| model.id.clone());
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
        serde_json::from_slice(plain).map(Some).map_err(|_| STORAGE)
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
}
