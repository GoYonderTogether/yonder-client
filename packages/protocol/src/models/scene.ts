import type { ModelEffort, Scene } from "./provider.ts";

/**
 * The five scene names in the order the settings page lists them. The server's `Scene` is the type,
 * defined once in `provider.ts` beside the rest of the scene model vocabulary; this is the one
 * client-side order, so a new scene added on the server still needs a row here.
 */
export const MODEL_SCENES: readonly Scene[] = ["chat", "task", "schedule", "memory", "proactive"];

/**
 * One place that answers with a provider, flattened for display. The server groups the same three
 * lists (`scenes`, `bots`, `taskSessions`); the client turns them into these lines.
 */
export type ProviderReference =
	| { kind: "global" }
	| { kind: "scene"; scene: Scene }
	| { kind: "bot"; id: string; name: string }
	| { kind: "task"; id: string; title: string | null };

/** `PUT /v1/models/task-sessions/:id`; `choice` is null to follow its Bot and the account. */
export interface UpdateTaskSessionModelRequest {
	choice?: string | null;
	effort?: ModelEffort | null;
}
