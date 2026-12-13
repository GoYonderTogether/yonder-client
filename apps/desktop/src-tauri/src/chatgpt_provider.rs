use crate::{
    chatgpt_oauth as oauth, chatgpt_provider_http as http,
    chatgpt_provider_store::{
        Error, Provider, ProviderDetails, ProviderState, ProviderView, Settings, Status, Storage,
        MAX_ACCOUNTS,
    },
    device_model::{Context, DeviceModelState},
};
use std::{
    future::{poll_fn, Future},
    pin::pin,
    task::Poll,
};
use tauri::{AppHandle, State, WebviewWindow};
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

pub(crate) async fn race<T>(interrupt: impl Future, work: impl Future<Output = T>) -> Option<T> {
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
            let id = account_id.unwrap_or_else(|| provider.login_id(&credentials));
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
    let (provider, credentials, grant) = {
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
            Ok((provider, removed.credentials, removed.relay))
        })?
    };
    if let Some(grant) = grant { device.revoke(&context, &grant); }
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
    for grant in provider.iter().flat_map(|p| &p.accounts).filter_map(|account| account.relay.as_ref()) {
        device.revoke(&context, grant);
    }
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

/// The subscription's remaining quota as ChatGPT itself reports it, for one account.
///
/// The same read the usage page makes (`/backend-api/wham/usage`), so a Bot or the settings
/// page can say how much of the five-hour window is left without opening a browser.
#[tauri::command]
pub async fn chatgpt_provider_quota(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: String,
) -> Result<crate::chatgpt_provider_http::Quota, Error> {
    let (generation, mut logout) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    let (token, workspace) = access_with_account(
        &device,
        &state,
        &store,
        &context,
        generation,
        &account_id,
        None,
    )
    .await?;
    race(
        logout.changed(),
        http::quota(&token, workspace.as_deref()),
    )
    .await
    .ok_or("device_unavailable")?
}

/// The credential plus the workspace id its ChatGPT backend call must name.
pub(crate) async fn access_with_account(
    device: &DeviceModelState,
    state: &ProviderState,
    store: &Storage<'_>,
    context: &Context,
    generation: u64,
    account_id: &str,
    selection: Option<(&str, Option<&str>)>,
) -> Result<(String, Option<String>), Error> {
    let token = access(device, state, store, context, generation, account_id, selection).await?;
    let _disk = store.lock()?;
    let provider = required(store.read()?)?;
    let workspace = provider
        .account(account_id)?
        .credentials
        .chatgpt_account_id
        .clone();
    Ok((token, workspace))
}

pub(crate) async fn access(
    device: &DeviceModelState,
    state: &ProviderState,
    store: &Storage<'_>,
    context: &Context,
    generation: u64,
    account_id: &str,
    selection: Option<(&str, Option<&str>)>,
) -> Result<String, Error> {
    let _mutation = state.mutations.lock().await;
    let _disk = store.lock()?;
    let mut provider = device.in_scope(context, generation, || required(store.read()?))?;
    let account = provider.account_mut(account_id)?;
    if matches!(account.status, Status::NeedsReauth) {
        return Err("needs_reauth");
    }
    if let Some((model, effort)) = selection {
        let selected = account
            .models
            .iter()
            .find(|item| item.id == model)
            .ok_or("model_unavailable")?;
        if effort.is_some_and(|effort| {
            !selected
                .efforts
                .as_ref()
                .is_some_and(|values| values.iter().any(|value| value == effort))
        }) {
            return Err("effort_unavailable");
        }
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

pub(crate) fn status_for<T>(result: &Result<T, Error>) -> Option<Status> {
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
    let (token, workspace) = access_with_account(
        &device,
        &state,
        &store,
        &context,
        generation,
        &account_id,
        None,
    )
    .await?;
    let result = race(logout.changed(), http::models(&token, workspace.as_deref()))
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
