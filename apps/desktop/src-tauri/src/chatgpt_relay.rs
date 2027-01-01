//! The only shareable unit is one explicitly approved model on one local subscription.
//! Account IDs, profile details and credentials never form part of an endpoint announcement.
use crate::{
    chatgpt_oauth::random_uuid,
    chatgpt_provider::access_with_account,
    chatgpt_provider_http::{response_frames, Model},
    chatgpt_provider_store::{
        Account, Error, Provider, ProviderState, ProviderView, Status, Storage,
    },
    device_model::{Context, DeviceModelState},
    device_model_http::{check_responses_body, Protocol},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State, WebviewWindow};

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Grant {
    pub(crate) endpoint_id: String,
    pub(crate) revision: u32,
    pub(crate) model: Option<String>,
}

impl Account {
    pub(crate) fn approved_model(&self) -> Option<(&Grant, &Model)> {
        if matches!(self.status, Status::NeedsReauth) {
            return None;
        }
        let grant = self.relay.as_ref()?;
        let id = grant.model.as_deref()?;
        Some((grant, self.models.iter().find(|model| model.id == id)?))
    }
}

impl Provider {
    fn share(&mut self, account_id: &str, model: Option<String>) -> Result<(), Error> {
        if let Some(id) = model.as_deref() {
            let account = self.account(account_id)?;
            if self.settings.selected_account_id.as_deref() != Some(account_id)
                || self.settings.selected_model.as_deref() != Some(id)
                || matches!(account.status, Status::NeedsReauth)
                || !account.models.iter().any(|item| item.id == id)
            {
                return Err("model_unavailable");
            }
        }
        // Keep the endpoint stable across a disable/enable cycle, but invalidate every old request.
        let account = self.account_mut(account_id)?;
        match &mut account.relay {
            Some(grant) if grant.model != model => {
                grant.revision = grant.revision.checked_add(1).ok_or("storage_error")?;
                grant.model = model;
            }
            None if model.is_some() => {
                account.relay = Some(Grant {
                    endpoint_id: random_uuid()?,
                    revision: 1,
                    model,
                })
            }
            _ => {}
        }
        Ok(())
    }

    pub(crate) fn approved(&self) -> impl Iterator<Item = (&Account, &Grant, &Model, String)> {
        self.accounts
            .iter()
            .enumerate()
            .filter_map(|(index, account)| {
                let (grant, model) = account.approved_model()?;
                Some((account, grant, model, format!("ChatGPT {}", index + 1)))
            })
    }

    fn declarations(&self) -> Vec<Value> {
        self.approved()
            .map(|(_, grant, model, name)| {
                let mut slot = json!({"id":model.id});
                if let Some(efforts) = &model.efforts {
                    let levels: Vec<&str> = efforts
                        .iter()
                        .filter_map(|e| match e.as_str() {
                            "none" => Some("off"),
                            "xhigh" => Some("max"),
                            "low" | "medium" | "high" => Some(e.as_str()),
                            _ => None,
                        })
                        .collect();
                    if !levels.is_empty() {
                        slot["efforts"] = json!(levels);
                    }
                }
                json!({"endpointId":grant.endpoint_id,"revision":grant.revision,"name":name,
                "protocol":"openai-responses","models":[slot]})
            })
            .collect()
    }

    fn authorize_relay(
        &self,
        endpoint_id: &str,
        revision: u32,
        body: &Value,
    ) -> Result<&Account, Error> {
        let (account, _, model, _) = self
            .approved()
            .find(|(_, grant, _, _)| grant.endpoint_id == endpoint_id && grant.revision == revision)
            .ok_or("upstream_rejected")?;
        if body.get("model").and_then(Value::as_str) != Some(&model.id) {
            return Err("model_not_found");
        }
        Ok(account)
    }
}

#[tauri::command]
pub async fn chatgpt_provider_share(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    state: State<'_, ProviderState>,
    context: Context,
    account_id: String,
    model: Option<String>,
) -> Result<ProviderView, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let _mutation = state.mutations.lock().await;
    let store = Storage::new(&app, &context)?;
    let _disk = store.lock()?;
    let (provider, old) = device.in_scope(&context, generation, || {
        let mut provider = store.read()?.ok_or("account_not_found")?;
        let old = provider
            .account(&account_id)?
            .relay
            .clone()
            .filter(|grant| grant.model != model);
        provider.share(&account_id, model)?;
        store.write(&provider)?;
        Ok((provider, old))
    })?;
    if let Some(old) = old {
        device.revoke(&context, &old);
    }
    Ok(provider.into())
}

#[tauri::command]
pub async fn device_model_subscriptions(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    context: Context,
) -> Result<Vec<Value>, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    let store = Storage::new(&app, &context)?;
    device.in_scope(&context, generation, || {
        Ok(store
            .read()?
            .map(|provider| provider.declarations())
            .unwrap_or_default())
    })
}

pub(crate) async fn run(
    app: &AppHandle,
    device: &DeviceModelState,
    state: &ProviderState,
    context: &Context,
    generation: u64,
    endpoint_id: &str,
    revision: u32,
    protocol: Protocol,
    body: Value,
    emit: impl FnMut(String) -> Result<(), Error>,
) -> Result<(), Error> {
    if protocol != Protocol::OpenaiResponses {
        return Err("upstream_rejected");
    }
    check_responses_body(&body)?;
    let store = Storage::new(app, context)?;
    let approved = || {
        device.in_scope(context, generation, || {
            let provider = store.read()?.ok_or("upstream_rejected")?;
            Ok(provider
                .authorize_relay(endpoint_id, revision, &body)?
                .id
                .clone())
        })
    };
    let account_id = approved()?;
    let model = body["model"].as_str().ok_or("model_not_found")?;
    let effort = body.pointer("/reasoning/effort").and_then(Value::as_str);
    let (session, selected_effort) = access_with_account(
        device,
        state,
        &store,
        context,
        generation,
        &account_id,
        Some((model, effort)),
    )
    .await
    .map_err(relay_error)?;
    // A queued call may have waited for a token refresh while the user revoked this particular endpoint.
    if approved()? != account_id {
        return Err("upstream_rejected");
    }
    let mut body = body;
    if let Some(value) = selected_effort {
        body["reasoning"] = json!({ "effort": value });
    }
    response_frames(&session, body, emit)
        .await
        .map_err(relay_error)
}

// A refresh and a model request use the same wire errors. Never classify a
// revoked grant or an expired credential as a transient transport failure.
fn relay_error(error: Error) -> Error {
    match error {
        "model_unavailable" => "model_not_found",
        "network_error" => "connection_interrupted",
        "usage_limit" => "quota_exhausted",
        "invalid_response" | "frame_bytes" | "total_bytes" | "idle"
        | "cancelled" | "endpoint_unavailable" | "timeout"
        | "quota_exhausted" | "insufficient_quota" | "rate_limited" | "connection_interrupted" => error,
        _ => "upstream_rejected",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_relay_errors_are_distinct_from_revoked_access() {
        assert_eq!(relay_error("network_error"), "connection_interrupted");
        assert_eq!(relay_error("needs_reauth"), "upstream_rejected");
        assert_eq!(relay_error("authorization_ineligible"), "upstream_rejected");
        assert_eq!(relay_error("usage_limit"), "quota_exhausted");
    }

    fn profile() -> Provider {
        let accounts: Vec<Value> = ["one", "two"].iter().map(|id| json!({
            "id": id, "status":"connected",
            "credentials":{"subject":id,"email":"secret@example.invalid","client_id":"registration",
                "refresh_token":"refresh","id_token":"identity","access_token":"token","expires_at": 123,"scopes":"test"},
            "models":[{"id":"same","label":"local label","efforts":["none","low","xhigh"]},{"id":"private","label":"private"}]
        })).collect();
        serde_json::from_value(json!({"host_id":"local","saved":true,"accounts":accounts,
            "settings":{"selectedAccountId":"one","selectedModel":"same","name":"private name","note":"private note"}})).unwrap()
    }

    #[test]
    fn grants_are_explicit_single_model_and_independent_across_logins() {
        let mut stored = profile();
        assert!(stored.declarations().is_empty());
        assert!(stored.share("one", Some("private".into())).is_err());
        assert!(stored.share("two", Some("same".into())).is_err());
        stored.share("one", Some("same".into())).unwrap();
        stored.settings.selected_account_id = Some("two".into());
        stored.share("two", Some("same".into())).unwrap();
        let mut restored: Provider =
            serde_json::from_slice(&serde_json::to_vec(&stored).unwrap()).unwrap();
        restored.settings.selected_model = Some("private".into());
        let declarations = restored.declarations();
        assert_eq!(declarations.len(), 2);
        assert_ne!(declarations[0]["endpointId"], declarations[1]["endpointId"]);
        for (index, endpoint) in declarations.iter().enumerate() {
            let id = endpoint["endpointId"].as_str().unwrap();
            assert!(crate::local_model_config::uuid4(id));
            assert_eq!(
                *endpoint,
                json!({"name":format!("ChatGPT {}", index+1),"endpointId":id,"revision":1,"protocol":"openai-responses",
                "models":[{"id":"same","efforts":["off","low","max"]}]})
            );
            let approved = restored
                .authorize_relay(id, 1, &json!({"model":"same"}))
                .unwrap();
            assert_eq!(approved.id, ["one", "two"][index]);
            assert!(restored
                .authorize_relay(id, 1, &json!({"model":"private"}))
                .is_err());
            assert!(restored
                .authorize_relay(id, 2, &json!({"model":"same"}))
                .is_err());
        }
        let id = declarations[0]["endpointId"].as_str().unwrap();
        restored.share("one", None).unwrap();
        assert_eq!(restored.declarations(), declarations[1..]);
        assert!(restored
            .authorize_relay(id, 1, &json!({"model":"same"}))
            .is_err());
        restored.settings.selected_account_id = Some("one".into());
        restored.share("one", Some("private".into())).unwrap();
        assert_eq!(restored.declarations()[0]["endpointId"], id);
        assert_eq!(restored.declarations()[0]["revision"], 3);
        let view = |provider: &Provider| {
            let copy: Provider = serde_json::from_value(serde_json::to_value(provider).unwrap()).unwrap();
            serde_json::to_value(ProviderView::from(copy)).unwrap()
        };
        assert_eq!(view(&restored)["accounts"][0]["botEndpointId"], id);
        restored.account_mut("one").unwrap().status = Status::NeedsReauth;
        assert_eq!(restored.declarations(), declarations[1..]);
        restored.account_mut("two").unwrap().models.clear();
        assert!(restored.declarations().is_empty());
        for account in view(&restored)["accounts"].as_array().unwrap() {
            assert!(account.get("botEndpointId").is_none());
        }
    }
}
