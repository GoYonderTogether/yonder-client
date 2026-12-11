//! The guide every local MCP client gets, written once and served three ways (SPEC §5.1): as
//! `initialize.instructions`, as the `yonder://guide` resource, and through the `get_guide` tool.

pub(super) const GUIDE_URI: &str = "yonder://guide";

/// The one guide every client gets, whether it reads `initialize.instructions`, `yonder://guide`
/// or the `get_guide` tool (SPEC §5.1). Written for a model that has to act on it at once.
pub(super) fn guide() -> &'static str {
    GUIDE
}

const GUIDE: &str = r#"# Yonder Local MCP

This is the local hub of the Yonder desktop app the user is signed in to. Use it to talk with their
Yonder Bot, read its past chats, dispatch and manage tasks that every Yonder client can see, read
and write model notes, and see which devices and connectors the account can use.

## Dispatching a task (the main use)

1. Call `list_models` first. Read `provider.note` and `model.note` — they are the user's own record
   of what each provider and model is good at, how stable it is and what it costs — plus each
   model's `efforts` and `deviceStatus`.
2. Choose the `choiceId` (mdl_…) and, when the model declares them, the `effort` that fit this
   job: code changes, UI work, long-context analysis, a quick look. Leave both out to let Yonder
   route by the Bot, the task scene and the fallback order.
3. Call `dispatch_subtask` with a `title` and an `instruction` that can be checked: goal, scope,
   constraints, acceptance. Add `sourceClient` with your own name so the user can tell clients
   apart. `mode: "background"` (the default) returns the task id at once.
4. Follow it with `get_task` or `list_tasks`: state, steps, progress, current tool, result. Use
   `manage_task` to pause, resume, cancel, change the requirement, or search the saved record.
5. When you learn something lasting — a provider was slow or rate-limited at some hour, a model is
   best for a kind of project — call `update_model_notes` (replace, append or clear; at most 500
   characters each). It takes effect at once and the user sees it in their settings.

Tasks dispatched here run with the account's execution tools (authorised device connectors, web
reads, skills) and **no private memory at all**: do not expect or ask for the user's memory, and do
not try to get it through a task.

## Talking with the Bot

`list_bots` names the Bots this account can chat with; `send_message` and `get_reply` are the
ordinary private chat, with the account's normal rules and billing. `list_conversations` and
`get_conversation_messages` read the user's own Bot chats and task sessions, and never mark their
messages read.

## Never

- This MCP deliberately has no memory tool, route or resource. Do not look for one.
- Never ask for, print or store a plaintext API key. No tool here accepts one, and a key-like note
  is refused.
- Only the signed-in user's own Bot chats and task sessions are reachable. Person-to-person chats,
  groups, system sessions and visitor chats are not.
- Do not sign in, sign out, change a password or phone number, delete an account or a Bot.
"#;
