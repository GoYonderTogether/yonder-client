import type { ModelEffort } from "../models/provider.ts";

/**
 * A subtask is a child run of a chat run (14-额度池与任务分工, 子任务一节). Its process never enters
 * the conversation; the client sees it through `subtask.updated` events and task notices.
 *
 * A subtask dispatched from outside Yonder (`POST /v1/subtasks`, the local MCP's `dispatch_subtask`)
 * has no parent run: it is its own task, listed on the items page like any other.
 */
export type SubtaskStatus = "running" | "background" | "paused" | "waiting_user" | "completed" | "failed" | "cancelled";

/** The live view of one subtask, keyed by its run id. */
export interface SubtaskSummary {
	id: string;
	conversationId: string;
	/** Null when the task was dispatched from outside Yonder rather than by a parent run. */
	parentRunId: string | null;
	title: string;
	status: SubtaskStatus;
	createdAt: string;
}

/** `POST /v1/subtasks`: dispatch a task straight into the shared items system. */
export interface DispatchSubtaskRequest {
	/** The target Bot (bot_…); the account's default Bot when omitted. */
	botId?: string;
	/** Bind to an existing private chat or task session; the Bot's direct chat when omitted. */
	conversationId?: string;
	/** 1..120 characters. */
	title: string;
	/** 1..8000 characters: goal, acceptance check, constraints and scope. */
	instruction: string;
	/** "fresh" (default) carries no chat history; "fork" needs an explicit conversationId. */
	context?: "fresh" | "fork";
	/** "background" (default) returns the task id at once; "auto" waits a short foreground window. */
	mode?: "background" | "auto";
	/** A model choice id (mdl_…); omitted follows the Bot → task scene → global routing. */
	model?: string;
	/** A reasoning level the chosen model declares. */
	effort?: ModelEffort;
	/** Which client dispatched it, 1..64 characters ("claude-code", "claude-desktop", …). */
	sourceClient?: string;
	/** Idempotency key, 1..64 characters, so a retry does not dispatch the same task twice. */
	clientNonce?: string;
}

export interface DispatchSubtaskResponse {
	taskId: string;
	itemId: string;
	botId: string;
	conversationId: string;
	title: string;
	status: string;
	background: boolean;
	modelChoice: string | null;
	thinkingEffort: ModelEffort | null;
	sourceClient: string | null;
	summary?: string;
	summaryTruncated?: boolean;
	files?: string[];
}

/** `POST /v1/items/:id/update`: change a running, paused or waiting subtask's requirement. */
export interface UpdateSubtaskRequest {
	instruction: string;
	strategy?: "interrupt" | "enqueue";
}

/** `GET /v1/items/:id/search?q=…`: keyword matches in a subtask's saved record; no model call. */
export interface SearchSubtaskDetailResponse {
	taskId: string;
	matches: Array<{ seq: number; kind: string; excerpt: string }>;
}
