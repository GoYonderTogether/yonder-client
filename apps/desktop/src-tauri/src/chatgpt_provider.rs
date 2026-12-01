use crate::{
    chatgpt_oauth as oauth, chatgpt_provider_http as http,
    chatgpt_provider_store::{
        Error, Provider, ProviderDetails, ProviderState, ProviderView, Settings, Status, Storage,
        MAX_ACCOUNTS,
    },
    device_model::{Context, DeviceModelState},
};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    future::{poll_fn, Future},
    pin::pin,
    task::Poll,
};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

fn required(provider: Option<Provider>) -> Result<Provider, Error> {
    provider.ok_or("account_not_found")
}

fn validate_details(name: &mut String, note: &mut Option<String>) -> Result<(), Error> {
    *name = name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("invalid_settings");
    }
    *note = note
        .take()
        .map(|note| note.trim().to_owned())
        .filter(|note| !note.is_empty());
    if note
        .as_ref()
        .is_some_and(|note| note.chars().count() > 280 || note.chars().any(char::is_control))
    {
        return Err("invalid_settings");
    }
    Ok(())
}

async fn race<T>(interrupt: impl Future, work: impl Future<Output = T>) -> Option<T> {
    let mut interrupt = pin!(interrupt);
    let mut work = pin!(work);
    poll_fn(|cx| {
        if interrupt.as_mut().poll(cx).is_ready() {
            return Poll::Ready(None);
        }
        work.as_mut().poll(cx).map(Some)
    })
    .await
}

#[tauri::command]
pub async fn chatgpt_provider_read(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    context: Context,
) -> Result<Option<ProviderView>, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    device.in_scope(&context, generation, || {
        Ok(store.read()?.map(ProviderView::from))
    })
}

#[tauri::command]
pub async fn chatgpt_provider_authorize(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: Option<String>,
    mut details: Option<ProviderDetails>,
) -> Result<ProviderView, Error> {
    let (generation, mut logout) = device.watch_scope(&window, &context)?;
    if let Some(details) = &mut details {
        validate_details(&mut details.name, &mut details.note)?;
    }
    let _authorization = state
        .authorization
        .try_lock()
        .map_err(|_| "provider_busy")?;
    let store = Storage::new(&app, &context)?;
    let current = device.in_scope(&context, generation, || store.read())?;
    let had_provider = current.is_some();
    let start = current.map_or_else(Provider::new, Ok)?;
    if account_id.is_none() && start.accounts.len() >= MAX_ACCOUNTS {
        return Err("too_many_accounts");
    }
    let previous = account_id
        .as_deref()
        .map(|id| start.account(id))
        .transpose()?
        .map(|account| &account.credentials);
    let (cancel, receiver) = oneshot::channel();
    *state.pending.lock().map_err(|_| "storage_error")? = Some((context.clone(), cancel));
    let result = race(
        logout.changed(),
        race(receiver, oauth::authorize(&app, &start.host_id, previous)),
    )
    .await
    .flatten()
    .unwrap_or(Err("authorization_cancelled"));
    let credentials = match result {
        Ok(connection) => connection,
        Err(error) => {
            state.cancel(&context)?;
            return Err(error);
        }
    };
    let reconnecting = account_id.is_some();
    let id = account_id
        .unwrap_or_else(|| format!("{:x}", Sha256::digest(credentials.client_id.as_bytes())));
    let result = async {
        let _mutation = state.mutations.lock().await;
        let _disk = store.lock()?;
        device.in_scope(&context, generation, || {
            if state
                .pending
                .lock()
                .map_err(|_| "storage_error")?
                .take()
                .is_none()
            {
                return Err("authorization_cancelled");
            }
            let mut provider = match store.read()? {
                Some(provider) if provider.host_id == start.host_id => provider,
                None if !had_provider => start,
                _ => return Err("provider_changed"),
            };
            provider.connect(id, credentials.clone(), reconnecting, details)?;
            store.write(&provider)?;
            Ok(provider.into())
        })
    }
    .await;
    if result.is_err() {
        state.cancel(&context)?;
        let _ = oauth::revoke(&credentials).await;
    }
    result
}

#[tauri::command]
pub fn chatgpt_provider_cancel(
    window: WebviewWindow,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
) -> Result<(), Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    device.in_scope(&context, generation, || state.cancel(&context))
}

#[tauri::command]
pub async fn chatgpt_provider_save(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    mut settings: Settings,
) -> Result<ProviderView, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    validate_details(&mut settings.name, &mut settings.note)?;
    let _mutation = state.mutations.lock().await;
    let store = Storage::new(&app, &context)?;
    let _disk = store.lock()?;
    device.in_scope(&context, generation, || {
        let mut provider = required(store.read()?)?;
        match settings.selected_account_id.as_deref() {
            Some(selected) => {
                let account = provider.account(selected)?;
                if settings
                    .selected_model
                    .as_ref()
                    .is_some_and(|id| !account.models.iter().any(|model| &model.id == id))
                {
                    return Err("model_unavailable");
                }
            }
            None if !provider.accounts.is_empty() => return Err("account_not_found"),
            None if settings.selected_model.is_some() => return Err("model_unavailable"),
            None => {}
        }
        provider.settings = settings;
        store.write(&provider)?;
        Ok(provider.into())
    })
}

#[tauri::command]
pub async fn chatgpt_provider_disconnect(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: String,
) -> Result<ProviderView, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let (provider, credentials) = {
        let _mutation = state.mutations.lock().await;
        let store = Storage::new(&app, &context)?;
        let _disk = store.lock()?;
        device.in_scope(&context, generation, || {
            let mut provider = required(store.read()?)?;
            let index = provider
                .accounts
                .iter()
                .position(|account| account.id == account_id)
                .ok_or("account_not_found")?;
            let removed = provider.accounts.remove(index);
            provider.reconcile_selection();
            store.write(&provider)?;
            Ok((provider, removed.credentials))
        })?
    };
    if !credentials.refresh_token.is_empty() {
        oauth::revoke(&credentials).await?;
    }
    device.in_scope(&context, generation, || Ok(provider.into()))
}

#[tauri::command]
pub async fn chatgpt_provider_delete(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
) -> Result<(), Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let provider = {
        let _mutation = state.mutations.lock().await;
        let store = Storage::new(&app, &context)?;
        let _disk = store.lock()?;
        device.in_scope(&context, generation, || {
            state.cancel(&context)?;
            let provider = store.read()?;
            store.remove()?;
            Ok(provider)
        })?
    };
    let mut revoke_failed = false;
    for account in provider.into_iter().flat_map(|provider| provider.accounts) {
        if !account.credentials.refresh_token.is_empty()
            && oauth::revoke(&account.credentials).await.is_err()
        {
            revoke_failed = true;
        }
    }
    if revoke_failed {
        Err("revocation_unconfirmed")
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn chatgpt_provider_open_usage(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    context: Context,
) -> Result<(), Error> {
    device.watch_scope(&window, &context)?;
    app.opener()
        .open_url("https://chatgpt.com/settings/usage", None::<&str>)
        .map_err(|_| "browser_unavailable")
}

async fn access(
    device: &DeviceModelState,
    state: &ProviderState,
    store: &Storage<'_>,
    context: &Context,
    generation: u64,
    account_id: &str,
    model: Option<&str>,
) -> Result<String, Error> {
    let _mutation = state.mutations.lock().await;
    let _disk = store.lock()?;
    let mut provider = device.in_scope(context, generation, || required(store.read()?))?;
    let account = provider.account_mut(account_id)?;
    if matches!(account.status, Status::NeedsReauth) {
        return Err("needs_reauth");
    }
    if model.is_some_and(|model| !account.models.iter().any(|item| item.id == model)) {
        return Err("model_unavailable");
    }
    let now = oauth::unix_now();
    if account.credentials.refresh_due(now) {
        match oauth::refresh(&account.credentials).await {
            Ok(credentials) => account.credentials = credentials,
            Err("needs_reauth") => {
                account.status = Status::NeedsReauth;
                account.credentials.access_token.clear();
                account.credentials.refresh_token.clear();
            }
            Err(error) => return Err(error),
        }
        let token = account.credentials.access_token.clone();
        let needs_reauth = matches!(account.status, Status::NeedsReauth);
        device.in_scope(context, generation, || store.write(&provider))?;
        if needs_reauth {
            return Err("needs_reauth");
        }
        return Ok(token);
    }
    if now >= account.credentials.expires_at {
        return Err("refresh_too_early");
    }
    Ok(account.credentials.access_token.clone())
}

fn status_for<T>(result: &Result<T, Error>) -> Option<Status> {
    match result {
        Ok(_) => Some(Status::Connected),
        Err("needs_reauth") => Some(Status::NeedsReauth),
        Err("usage_limit") => Some(Status::UsageLimit),
        _ => None,
    }
}

#[tauri::command]
pub async fn chatgpt_provider_models(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: String,
) -> Result<ProviderView, Error> {
    let (generation, mut logout) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    let token = access(
        &device,
        &state,
        &store,
        &context,
        generation,
        &account_id,
        None,
    )
    .await?;
    let result = race(logout.changed(), http::models(&token))
        .await
        .ok_or("device_unavailable")?;
    let _mutation = state.mutations.lock().await;
    let _disk = store.lock()?;
    device.in_scope(&context, generation, || {
        let mut provider = required(store.read()?)?;
        let account = provider.account_mut(&account_id)?;
        if account.credentials.access_token == token {
            match &result {
                Ok(models) => {
                    account.models = models.clone();
                    provider.reconcile_selection();
                    store.write(&provider)?;
                }
                Err("needs_reauth") => {
                    account.status = Status::NeedsReauth;
                    store.write(&provider)?;
                }
                _ => {}
            }
        }
        result.map(|_| provider.into())
    })
}

#[derive(Serialize)]
pub struct TestResult {
    text: String,
}

#[tauri::command]
pub async fn chatgpt_provider_test(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: String,
    model: String,
) -> Result<TestResult, Error> {
    let (generation, mut logout) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    let token = access(
        &device,
        &state,
        &store,
        &context,
        generation,
        &account_id,
        Some(&model),
    )
    .await?;
    let input = [json!({"role": "user", "content": "Reply with exactly: OK"})];
    let mut text = String::new();
    let result = race(
        logout.changed(),
        http::stream(&token, &model, &input, |delta| {
            device.in_scope(&context, generation, || {
                text.push_str(delta);
                Ok(())
            })
        }),
    )
    .await
    .ok_or("device_unavailable")?
    .and_then(|_| http::verified_text(text, &token));
    if let Some(status) = status_for(&result) {
        let _mutation = state.mutations.lock().await;
        let _disk = store.lock()?;
        device.in_scope(&context, generation, || {
            let mut provider = required(store.read()?)?;
            let account = provider.account_mut(&account_id)?;
            if account.credentials.access_token == token {
                account.status = status;
                store.write(&provider)?;
            }
            Ok(())
        })?;
    }
    device.in_scope(&context, generation, || {
        result.map(|text| TestResult { text })
    })
}
