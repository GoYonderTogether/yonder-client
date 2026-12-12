//! The format checks the local Bot MCP makes before a call reaches the WebView (SPEC §5.3): an id
//! prefix, a length, two mutually exclusive arguments. A refusal is `-32602` and says nothing
//! about the account.

use crate::desktop_bot_mcp_tools::{
    DiagnosticsAction, ManageAction, Tool,
};

/// A format check made here, before a call reaches the WebView: an id prefix, a length, two
/// mutually exclusive arguments. A refusal is `-32602` and names nothing about the account.
pub(crate) fn invalid(tool: &Tool) -> Option<&'static str> {
    match tool {
        Tool::SendMessage(input)
            if !valid_id(&input.bot_id)
                || !(1..=32_000).contains(&input.message.len())
                || input.message.trim().is_empty()
                || input.message.contains('\0') =>
        {
            Some("Invalid Bot ID or message")
        }
        Tool::GetReply(input)
            if !valid_id(&input.message_id)
                || input.conversation_id.as_deref().is_some_and(|id| !valid_id(id)) =>
        {
            Some("Invalid message or conversation ID")
        }
        Tool::ListConversations(input)
            if input.bot_id.as_deref().is_some_and(|id| !valid_id(id))
                || !within(&input.limit, 1, 100) =>
        {
            Some("Invalid Bot ID, or limit outside 1..100")
        }
        Tool::GetConversationMessages(input)
            if !valid_id(&input.conversation_id)
                || input.before.is_some() && input.after.is_some()
                || input.before.as_deref().is_some_and(|id| !valid_id(id))
                || input.after.as_deref().is_some_and(|id| !valid_id(id))
                || !within(&input.limit, 1, 100) =>
        {
            Some("Invalid conversation paging")
        }
        Tool::ListModels(input)
            if input.provider_id.as_deref().is_some_and(|id| !valid_id(id))
                || input
                    .choice_ids
                    .as_ref()
                    .is_some_and(|ids| ids.len() > 100 || ids.iter().any(|id| !valid_id(id))) =>
        {
            Some("Invalid model filter")
        }
        Tool::UpdateModelNotes(input)
            if input.items.is_empty()
                || input.items.len() > 50
                || input.items.iter().any(|item| {
                    !valid_id(&item.id)
                        || item.note.as_deref().is_some_and(|text| text.len() > 500 || text.contains('\0'))
                        || item
                            .separator
                            .as_deref()
                            .is_some_and(|separator| separator.len() > 8)
                }) =>
        {
            Some("Invalid note update")
        }
        Tool::DispatchSubtask(input)
            if input.title.trim().is_empty()
                || input.title.len() > 120
                || input.instruction.trim().is_empty()
                || input.instruction.len() > 32_000
                || input.instruction.contains('\0')
                || input.bot_id.as_deref().is_some_and(|id| !valid_id(id))
                || input
                    .conversation_id
                    .as_deref()
                    .is_some_and(|id| !valid_id(id))
                || input.model.as_deref().is_some_and(|id| !valid_id(id))
                || input
                    .source_client
                    .as_deref()
                    .is_some_and(|text| text.is_empty() || text.len() > 64 || text.contains('\0'))
                || input
                    .client_nonce
                    .as_deref()
                    .is_some_and(|text| text.is_empty() || text.len() > 64 || text.contains('\0')) =>
        {
            Some("Invalid subtask")
        }
        Tool::ListTasks(input)
            if input.bot_id.as_deref().is_some_and(|id| !valid_id(id))
                || input.state.as_deref().is_some_and(|text| text.len() > 200)
                || input.source.as_deref().is_some_and(|text| text.len() > 200)
                || input
                    .source_client
                    .as_deref()
                    .is_some_and(|text| text.is_empty() || text.len() > 64)
                || !within(&input.limit, 1, 100) =>
        {
            Some("Invalid task filter")
        }
        Tool::GetTask(input) if !valid_id(&input.task_id) => Some("Invalid task ID"),
        Tool::ManageTask(input)
            if !valid_id(&input.task_id)
                || matches!(input.action, ManageAction::Update)
                    != input.instruction.as_deref().is_some_and(|text| !text.trim().is_empty() && text.len() <= 32_000)
                || matches!(input.action, ManageAction::Detail)
                    != input
                        .query
                        .as_deref()
                        .is_some_and(|text| !text.trim().is_empty() && text.len() <= 200)
                || input.strategy.is_some() && !matches!(input.action, ManageAction::Update) =>
        {
            Some("Invalid task action")
        }
        Tool::DeviceDiagnostics(input)
            if match input.action {
                DiagnosticsAction::List => input.device_id.is_some(),
                _ => input.device_id.as_deref().is_none_or(|id| !valid_device_ref(id, "dev_")),
            } =>
        {
            Some("Invalid device ID")
        }
        Tool::DeviceDiagnostics(input)
            if input.policy.is_some() && !matches!(input.action, DiagnosticsAction::Update) =>
        {
            Some("Policy is only accepted for update")
        }
        Tool::DeviceConnectorCalendarProbe(input)
            if !valid_device_ref(&input.device_id, "dev_")
                || input
                    .connection_id
                    .as_deref()
                    .is_some_and(|id| !valid_device_ref(id, "con_"))
                || input.from.len() != 10
                || input.to.len() != 10 =>
        {
            Some("Invalid device, connection or date range")
        }
        _ => None,
    }
}

fn within(limit: &Option<u16>, min: u16, max: u16) -> bool {
    limit.is_none_or(|value| (min..=max).contains(&value))
}

fn valid_id(value: &str) -> bool {
    (1..=180).contains(&value.len())
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '@' | '.'))
}

fn valid_device_ref(value: &str, prefix: &str) -> bool {
    value.strip_prefix(prefix).is_some_and(|suffix| {
        suffix.len() == 26 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
    })
}
