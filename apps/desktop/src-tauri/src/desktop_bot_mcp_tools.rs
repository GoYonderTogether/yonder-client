//! The tools the local Bot MCP exposes, their JSON schemas, and the format checks the Rust layer
//! makes before anything reaches the WebView (SPEC §5.2, §5.3). The guide is its own module.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The protocol version this server speaks when the client asks for one it does not know.
pub(super) const PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "name",
    content = "arguments",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Tool {
    GetGuide(Empty),
    ListBots(Empty),
    ListConversations(ListConversations),
    GetConversationMessages(GetConversationMessages),
    SendMessage(SendMessage),
    GetReply(GetReply),
    ListModels(ListModels),
    UpdateModelNotes(UpdateModelNotes),
    DispatchSubtask(DispatchSubtask),
    ListTasks(ListTasks),
    GetTask(GetTask),
    ManageTask(ManageTask),
    ListCapabilities(Empty),
    DeviceDiagnostics(DeviceDiagnostics),
    DeviceConnectorCalendarProbe(DeviceConnectorCalendarProbe),
    #[serde(skip_deserializing)]
    DiagnosticsAccess(Empty),
}

impl Tool {
    /// Whether this call may send a message into a chat; the WebView reserves it before sending.
    pub(super) fn can_send(&self) -> bool {
        matches!(self, Self::SendMessage(_))
    }

    /// Whether the WebView has to answer this call at all: the guide is served here, in Rust.
    pub(super) fn served_locally(&self) -> bool {
        matches!(self, Self::GetGuide(_))
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Empty {}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendMessage {
    pub bot_id: String,
    pub message: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GetReply {
    pub message_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conversation_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListConversations {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_task_sessions: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u16>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GetConversationMessages {
    pub conversation_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u16>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListModels {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_offline: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_platform: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub choice_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note_mode: Option<NoteMode>,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum NoteMode {
    Auto,
    Full,
    Brief,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateModelNotes {
    pub items: Vec<NoteItem>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteItem {
    pub target_kind: NoteTarget,
    pub id: String,
    pub mode: NoteUpdate,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub separator: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum NoteTarget {
    Provider,
    Model,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum NoteUpdate {
    Replace,
    Append,
    Clear,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DispatchSubtask {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conversation_id: Option<String>,
    pub title: String,
    pub instruction: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<SubtaskContext>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mode: Option<SubtaskMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<Effort>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_client: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_nonce: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum SubtaskContext {
    Fresh,
    Fork,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum SubtaskMode {
    Background,
    Auto,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum Effort {
    Off,
    Low,
    Medium,
    High,
    Max,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListTasks {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bot_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_client: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub include_archived: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u16>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GetTask {
    pub task_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManageTask {
    pub action: ManageAction,
    pub task_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instruction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strategy: Option<ManageStrategy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub query: Option<String>,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum ManageAction {
    Pause,
    Resume,
    Cancel,
    Update,
    Detail,
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum ManageStrategy {
    Interrupt,
    Enqueue,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceDiagnostics {
    pub action: DiagnosticsAction,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub policy: Option<DiagnosticsUpdatePolicy>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceConnectorCalendarProbe {
    pub device_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection_id: Option<String>,
    pub from: String,
    pub to: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticsAction {
    List,
    Status,
    Logs,
    Update,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticsUpdatePolicy {
    AfterIdle,
    InstallNow,
}

/// The tool list a client sees. `diagnostics` adds the developer tools, which stay out of the
/// ordinary list entirely (SPEC §5.2 (14)).
pub(super) fn tools(diagnostics: bool) -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "get_guide",
            "description": "Read this MCP's own usage guide: the recommended subtask workflow, how to pick a model, and what is off limits.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
        }),
        json!({
            "name": "list_bots",
            "description": "List Yonder Bots with a direct chat available to the signed-in user.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
        }),
        json!({
            "name": "list_conversations",
            "description": "List the signed-in user's direct chats with their own Bots and their own task sessions, newest first. Never a person-to-person chat, a group or a visitor chat.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "botId": { "type": "string", "description": "Only this Bot's chats." },
                    "includeTaskSessions": { "type": "boolean", "description": "Include the user's own task sessions. Default true." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "Default 30." },
                },
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "get_conversation_messages",
            "description": "Read one Bot direct chat's or task session's history, newest page first. Reading never marks the owner's messages read.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "conversationId": { "type": "string", "description": "From list_conversations." },
                    "before": { "type": "string", "description": "Page backwards from this message id." },
                    "after": { "type": "string", "description": "Page forwards from this message id. Mutually exclusive with before." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "Default 30." },
                },
                "required": ["conversationId"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "send_message",
            "description": "Send text to a Yonder Bot in a direct chat. Returns a message ID. Use get_reply to check for its reply.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "botId": { "type": "string", "description": "Bot ID from list_bots or a public Bot @handle." },
                    "message": { "type": "string" },
                },
                "required": ["botId", "message"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "get_reply",
            "description": "Check for the reply to one message. Poll the same ID while pending. With conversationId, a message sent before Yonder restarted can still be found.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "messageId": { "type": "string" },
                    "conversationId": { "type": "string", "description": "The chat the message was sent to, from send_message." },
                },
                "required": ["messageId"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "list_models",
            "description": "Read the models this account can run, their choice ids, effort levels, online status, and each provider's and model's note. Read the notes before choosing a model for a task.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "includeOffline": { "type": "boolean", "description": "Also list device models whose device is offline. Default false." },
                    "includePlatform": { "type": "boolean", "description": "Include the platform's own models. Default true." },
                    "providerId": { "type": "string", "description": "Only this provider's models." },
                    "choiceIds": { "type": "array", "items": { "type": "string" }, "description": "Only these exact choices (mdl_…)." },
                    "noteMode": { "enum": ["auto", "full", "brief"], "description": "auto: full notes up to 20 models, previews above. brief: every note at 100 characters. full: every note in full." },
                },
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "update_model_notes",
            "description": "Write one or many provider and model notes in one transaction (replace, append or clear). At most 500 characters each; a key-like text is refused. Takes effect at once.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 50,
                        "items": {
                            "type": "object",
                            "properties": {
                                "targetKind": { "enum": ["provider", "model"] },
                                "id": { "type": "string", "description": "prv_… or mdl_…" },
                                "mode": { "enum": ["replace", "append", "clear"] },
                                "note": { "type": "string" },
                                "separator": { "type": "string" },
                            },
                            "required": ["targetKind", "id", "mode"],
                            "additionalProperties": false,
                        },
                    },
                },
                "required": ["items"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "dispatch_subtask",
            "description": "Dispatch a task straight into Yonder's shared task list, with its own model and effort. Runs with execution tools and no private memory. Returns the task id at once in background mode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "botId": { "type": "string", "description": "The Bot that runs it. Default: the account's main Bot." },
                    "conversationId": { "type": "string", "description": "Bind to a chat or task session. Default: the Bot's direct chat." },
                    "title": { "type": "string", "description": "1..120 characters." },
                    "instruction": { "type": "string", "description": "Goal, scope, constraints and acceptance check." },
                    "context": { "enum": ["fresh", "fork"], "description": "fresh (default) carries no chat history; fork needs conversationId." },
                    "mode": { "enum": ["background", "auto"], "description": "background (default) returns at once; auto waits a short foreground window." },
                    "model": { "type": "string", "description": "A choice id from list_models (mdl_…)." },
                    "effort": { "enum": ["off", "low", "medium", "high", "max"] },
                    "sourceClient": { "type": "string", "description": "Which client dispatched it, e.g. claude-code." },
                    "clientNonce": { "type": "string", "description": "Idempotency key so a retry does not dispatch twice." },
                },
                "required": ["title", "instruction"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "list_tasks",
            "description": "List this account's tasks and items across every client that dispatched them, newest first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "botId": { "type": "string" },
                    "state": { "type": "string", "description": "One state or a comma-separated list: running, waiting_user, paused, completed, failed, cancelled." },
                    "source": { "type": "string", "description": "subtask, conversation, schedule_run, meeting or visit." },
                    "sourceClient": { "type": "string", "description": "Only tasks this client dispatched." },
                    "includeArchived": { "type": "boolean" },
                    "cursor": { "type": "string", "description": "The nextCursor of the previous page." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "Default 20." },
                },
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "get_task",
            "description": "Read one task or item: state, steps, progress, current tool, result, failure reason and the model it ran with.",
            "inputSchema": {
                "type": "object",
                "properties": { "taskId": { "type": "string", "description": "run_…, srn_…, mtg_…, owr_… or cnv_…" } },
                "required": ["taskId"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "manage_task",
            "description": "Drive one task: pause, resume, cancel, change its requirement, or search its saved record. Every action is scoped to this account.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "enum": ["pause", "resume", "cancel", "update", "detail"] },
                    "taskId": { "type": "string" },
                    "instruction": { "type": "string", "description": "update only: the new requirement." },
                    "strategy": { "enum": ["interrupt", "enqueue"], "description": "update only; default interrupt." },
                    "query": { "type": "string", "description": "detail only: the words to search for." },
                },
                "required": ["action", "taskId"],
                "additionalProperties": false,
            },
        }),
        json!({
            "name": "list_capabilities",
            "description": "List the account's devices and the connectors they authorised, so a task can name the device and connector it needs. Metadata only, never file or calendar contents.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
        }),
    ];
    if diagnostics {
        tools.push(json!({
            "name": "device_diagnostics",
            "description": "List your devices or request status, sanitized diagnostics, or an update from one opted-in device.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "enum": ["list", "status", "logs", "update"] },
                    "deviceId": { "type": "string", "description": "Device ID returned by list. Required for status, logs, or update." },
                    "policy": { "enum": ["after_idle", "install_now"], "description": "Update only. Default is after_idle." },
                },
                "required": ["action"],
                "additionalProperties": false,
            },
        }));
        tools.push(json!({
            "name": "device_connector_calendar_probe",
            "description": "Check one opted-in device's authorized calendar in a date range up to 31 days. Returns only the number read and whether more entries are available.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "deviceId": { "type": "string" },
                    "connectionId": { "type": "string", "description": "Use when the target device has more than one eligible calendar connection." },
                    "from": { "type": "string", "format": "date", "description": "First calendar date, inclusive." },
                    "to": { "type": "string", "format": "date", "description": "Last calendar date, inclusive." }
                },
                "required": ["deviceId", "from", "to"],
                "additionalProperties": false
            }
        }));
    }
    tools
}
