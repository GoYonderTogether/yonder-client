use crate::{
    chatgpt_provider::{access_with_account, race, status_for},
    chatgpt_provider_http as http,
    chatgpt_provider_store::{Error, ProviderState, Storage},
    device_model::{Context, DeviceModelState},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    future::{pending, Future},
    sync::Mutex,
};
use tauri::{ipc::Channel, AppHandle, State, WebviewWindow};
use tokio::sync::oneshot;

const MAX_OUTPUT: usize = 512 * 1024;
const MAX_INPUT: usize = 192 * 1024;

#[derive(Default)]
pub struct ChatGptInferenceState(Mutex<HashMap<String, Active>>);

struct Active {
    context: Context,
    generation: u64,
    cancel: Option<oneshot::Sender<()>>,
}

struct Run<'a> {
    state: &'a ChatGptInferenceState,
    id: String,
}

impl Drop for Run<'_> {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.state.0.lock() {
            runs.remove(&self.id);
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Role {
    User,
    Assistant,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Message {
    role: Role,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    id: String,
    account_id: String,
    model: String,
    effort: Option<String>,
    messages: Vec<Message>,
}

impl Request {
    fn valid(&self) -> bool {
        self.id.len() == 36
            && self
                .id
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
            && self.messages.len() <= 64
            && self
                .messages
                .last()
                .is_some_and(|message| matches!(message.role, Role::User))
            && self
                .messages
                .iter()
                .all(|message| !message.content.trim().is_empty())
            && self
                .messages
                .iter()
                .map(|message| message.content.len())
                .sum::<usize>()
                <= MAX_INPUT
    }
}

#[tauri::command]
pub async fn chatgpt_provider_run(
    window: WebviewWindow,
    app: AppHandle,
    device: State<'_, DeviceModelState>,
    provider: State<'_, ProviderState>,
    inference: State<'_, ChatGptInferenceState>,
    context: Context,
    request: Request,
    on_delta: Channel<String>,
) -> Result<InferenceResult, Error> {
    if !request.valid() {
        return Err("invalid_request");
    }
    let (generation, logout) = device.watch_scope(&window, &context)?;
    let (send, receive) = oneshot::channel();
    let _run = device.in_scope(&context, generation, || {
        let mut runs = inference.0.lock().map_err(|_| "storage_error")?;
        if runs.contains_key(&request.id) || runs.len() >= 4 {
            return Err("provider_busy");
        }
        runs.insert(
            request.id.clone(),
            Active {
                context: context.clone(),
                generation,
                cancel: Some(send),
            },
        );
        Ok(Run {
            state: &inference,
            id: request.id,
        })
    })?;
    complete(
        Scope {
            app: &app,
            device: &device,
            provider: &provider,
            context: &context,
            generation,
            logout,
        },
        &request.account_id,
        &request.model,
        request.effort.as_deref(),
        &request.messages,
        receive,
        |delta| {
            on_delta
                .send(delta.to_owned())
                .map_err(|_| "request_cancelled")
        },
    )
    .await
}

#[tauri::command]
pub fn chatgpt_provider_stop(
    window: WebviewWindow,
    device: State<'_, DeviceModelState>,
    inference: State<'_, ChatGptInferenceState>,
    context: Context,
    id: String,
) -> Result<bool, Error> {
    let (generation, _) = device.watch_scope(&window, &context)?;
    device.in_scope(&context, generation, || {
        let mut runs = inference.0.lock().map_err(|_| "storage_error")?;
        if let Some(active) = runs
            .get_mut(&id)
            .filter(|run| run.context == context && run.generation == generation)
        {
            if let Some(cancel) = active.cancel.take() {
                return Ok(cancel.send(()).is_ok());
            }
        }
        Ok(false)
    })
}

#[derive(Serialize)]
pub struct InferenceResult {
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
) -> Result<InferenceResult, Error> {
    let (generation, logout) = device.watch_scope(&window, &context)?;
    complete(
        Scope {
            app: &app,
            device: &device,
            provider: &state,
            context: &context,
            generation,
            logout,
        },
        &account_id,
        &model,
        None,
        &[Message {
            role: Role::User,
            content: "Reply with exactly: OK".into(),
        }],
        pending::<()>(),
        |_| Ok(()),
    )
    .await
}

struct Scope<'a> {
    app: &'a AppHandle,
    device: &'a DeviceModelState,
    provider: &'a ProviderState,
    context: &'a Context,
    generation: u64,
    logout: tokio::sync::watch::Receiver<()>,
}

async fn complete(
    scope: Scope<'_>,
    account: &str,
    model: &str,
    effort: Option<&str>,
    messages: &[Message],
    cancel: impl Future,
    mut emit: impl FnMut(&str) -> Result<(), Error>,
) -> Result<InferenceResult, Error> {
    let Scope {
        app,
        device,
        provider,
        context,
        generation,
        mut logout,
    } = scope;
    let store = Storage::new(app, context)?;
    let (session, selected_effort) = access_with_account(
        device,
        provider,
        &store,
        context,
        generation,
        account,
        Some((model, effort)),
    )
    .await?;
    let mut output = Output::default();
    let result = race(
        logout.changed(),
        race(
            cancel,
            http::stream(&session, model, messages, selected_effort.as_deref(), |delta| {
                device.in_scope(context, generation, || {
                    output.push(delta, &session.token, &mut emit)
                })
            }),
        ),
    )
    .await
    .ok_or("device_unavailable")?
    .ok_or("request_cancelled")?
    .and_then(|_| {
        let text = http::verified_text(output.text, &session.token)?;
        if output.sent < text.len() {
            device.in_scope(context, generation, || emit(&text[output.sent..]))?;
        }
        Ok(InferenceResult { text })
    });
    if let Some(status) = status_for(&result) {
        let _mutation = provider.mutations.lock().await;
        let _disk = store.lock()?;
        device.in_scope(context, generation, || {
            let Some(mut current) = store.read()? else {
                return Ok(());
            };
            let Ok(account) = current.account_mut(account) else {
                return Ok(());
            };
            if account.credentials.access_token == session.token {
                account.status = status;
                store.write(&current)?;
            }
            Ok(())
        })?;
    }
    device.in_scope(context, generation, || result)
}

#[derive(Default)]
struct Output {
    text: String,
    sent: usize,
}

impl Output {
    fn push(
        &mut self,
        delta: &str,
        token: &str,
        emit: &mut impl FnMut(&str) -> Result<(), Error>,
    ) -> Result<(), Error> {
        self.text.push_str(delta);
        let unsent = &self.text[self.sent..];
        if unsent.contains(token) {
            return Err("invalid_response");
        }
        if self.text.len() > MAX_OUTPUT {
            return Err("output_limit");
        }
        // Hold a possible credential prefix across events so a provider cannot echo it in pieces.
        let bytes = unsent.as_bytes();
        let token = token.as_bytes();
        let held = (1..=bytes.len().min(token.len().saturating_sub(1)))
            .rev()
            .find(|len| bytes.ends_with(&token[..*len]))
            .unwrap_or(0);
        let end = unsent.len() - held;
        if let Some(safe) = unsent.get(..end).filter(|part| !part.is_empty()) {
            emit(safe)?;
            self.sent += safe.len();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_does_not_publish_a_credential_split_across_events() {
        let mut output = Output::default();
        let mut seen = String::new();
        let mut emit = |delta: &str| {
            seen.push_str(delta);
            Ok(())
        };
        assert_eq!(output.push("消息 cre", "credential", &mut emit), Ok(()));
        assert_eq!(output.push("den", "credential", &mut emit), Ok(()));
        assert_eq!(
            output.push("tial", "credential", &mut emit),
            Err("invalid_response")
        );
        assert_eq!(seen, "消息 ");
    }

    #[test]
    fn local_output_limit_keeps_only_already_safe_text() {
        let mut output = Output::default();
        let mut seen = String::new();
        let mut emit = |delta: &str| {
            seen.push_str(delta);
            Ok(())
        };
        assert_eq!(output.push("消息 cre", "credential", &mut emit), Ok(()));
        assert_eq!(
            output.push(&"x".repeat(MAX_OUTPUT), "credential", &mut emit),
            Err("output_limit")
        );
        assert_eq!(seen, "消息 ");
    }
}
