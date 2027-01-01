import type { ConnectorIntakeCard, Conversation, SendMessageRequest } from "./chat.ts";

/** One completed desktop reply shared with the main Bot. */
export interface LocalTaskResultRequest {
	ownerId: string;
	deviceId: string;
	sessionId: string;
	taskId: string;
	resultId: string;
	/** One-based position of the completed reply in this task's local transcript. */
	turn: number;
	model: string;
	request: string;
	latestRequest?: string;
	result: string;
	/** Original Unicode code point counts for middle excerpts only. An empty map means
	 * all supplied fields fit. Older desktops omit the map, leaving coverage unknown. */
	originalLengths?: Partial<Record<"model" | "request" | "latestRequest" | "result", number>>;
}

/**
 * The item list (16-3 事项与 Bot 分工 第八节): one user-visible list merged from the three records
 * that already carry an owner and a lifecycle — a Bot's subtask, one firing of a schedule, and a
 * meeting's processing. There is no items table; this is a read view over the sources.
 */

/** Where an item came from. The client does not group by it, but the detail view names it. */
export type ItemSource = "subtask" | "schedule_run" | "meeting" | "visit" | "conversation";

/**
 * The one state an item is in. It is the source's own stored state, not a derived one: `background`
 * is a presentation of `running`, and a source that cannot express a state does not produce it.
 */
export type ItemState = "running" | "waiting_user" | "paused" | "completed" | "failed" | "cancelled";

/** One line of an item: what it produced, or — while it runs — nothing yet. */
export interface ItemSummary {
	id: string;
	source: ItemSource;
	title: string;
	iconId?: import("./task-icons.ts").TaskIconId;
	/** Related executions within this account and Bot. Each item retains its own ID. */
	groupId?: string;
	/** Execution surfaced by this item, prioritizing open questions over newer outcomes. */
	executionId?: string;
	/** Visible executions, oldest first. Do not infer identity from titles or conversation. */
	executionIds?: string[];
	/** User-facing progress from the latest verified report, not an execution state. */
	progressMarkdown?: string;
	/** Optional compact label for lists. The original title remains authoritative. */
	briefTitle?: string;
	/** A short, current account of the result. Never determines the item's state. */
	latestSummary?: string;
	/** The viewer may request a preview of this result. */
	canBrief?: true;
	state: ItemState;
	/** The Bot that owns this item, as the source stores it. */
	botMemberId: string;
	conversationId: string;
	startedAt: string;
	/** Null while the item has not finished. */
	endedAt: string | null;
	/** What it produced, in the source's own words; null while it runs. */
	result: string | null;
	/**
	 * The real reason it failed or was cancelled, as the source records it — a code such as
	 * `run_error`, `schedule_missed` or `background_quota_exhausted`. Never a stand-in for a result.
	 */
	failureReason: string | null;
	waitingReason?: string;
	/** Older servers may flag a quiet wait. It remains actionable. */
	deferred?: true;
	archived?: boolean;
	/** The model choice id (mdl_…) a subtask was dispatched with; absent when it follows routing. */
	modelChoice?: string | null;
	/** The model a subtask actually declared or last ran with, so other clients can name it. */
	effectiveModel?: string | null;
	/** The reasoning level a subtask was dispatched with. */
	thinkingEffort?: import("../models/provider.ts").ModelEffort | null;
	/** Which client dispatched it ("claude-code", "claude-desktop", "yonder-chat", …). */
	sourceClient?: string | null;
}

export interface UpdateItemRequest {
	title?: string;
	archived?: boolean;
}

/** One recorded step of the work. The detail view shows them in order. */
export interface ItemStep {
	kind: string;
	detail: Record<string, unknown> | null;
	at: string;
}

/**
 * How far one item's work has got, as the source that records it can say (PLAN.md 4.4-H, README 3.2
 * E). The page and the Bot read the same record, so a progress claim is never an impression.
 */
export interface ItemProgress {
	/** What `done` counts, so a reader never mistakes rows read for a fraction finished. */
	unit: "batches" | "rows" | "steps";
	/** A whole percent of the work done; null when the source has no total to measure against. */
	percent: number | null;
	done: number;
	/** The count the work ends at; null when the source does not know it in advance. */
	total: number | null;
}

/**
 * What a running item is doing right now: the last tool the model called and the newest tool error,
 * both as the run recorded them. Null while nothing is running (a settled item, a queued one).
 */
export interface ItemActivity {
	currentLabel?: string | null;
	/** The last tool the model called, by its tool name. */
	currentTool: string | null;
	/** The real code of the newest tool call that failed, never a rewrite of it. */
	lastError: string | null;
	at: string;
}

/** `GET /v1/items/:id`: everything the item page shows. */
export interface ItemDetail extends ItemExecution {
	/** Original records with their own IDs, messages and lifecycle controls. Oldest first. */
	executions?: ItemExecution[];
}

export interface ItemExecution extends ItemSummary {
	/** Authorized source messages, retaining their original conversation and message IDs. */
	relatedMessages?: import("./chat.ts").Message[];
	/** Original visible intake card and first-pass window. Does not imply a current grant. */
	connectorIntake?: ConnectorIntakeCard;
	/** True only when this signed-in device can request a preview. Recheck access on open. */
	photoPreviewAvailable?: boolean;
	/** Show the result separately when the conversation has no corresponding reply. */
	resultDisplay?: "standalone";
	outwardRequest?: import("./outward.ts").OutwardRequestCard;
	/** What was asked for; null for a source with no instruction (a meeting). */
	instruction: string | null;
	/** Empty when the source records no steps. */
	steps: ItemStep[];
	/** How far the work has got, when the source counts it (a recording's batches, an import's rows). */
	progress?: ItemProgress | null;
	/** What it is doing right now while it runs; null otherwise. */
	activity?: ItemActivity | null;
	/** Files the item's end named as its output, as memory paths (from `item_end`, PLAN.md 3-C). */
	files?: string[];
	/**
	 * While an item is paused, why and when it is tried again: an import whose device went away names
	 * the device's own reason, so the page and the Bot read the same word (PLAN.md 4.2-G, 4.4-H).
	 */
	pause?: { reason: string; retryAt: string | null };
	/** True only for a subtask: it is the source whose lifecycle the user may drive from here. */
	cancellable: boolean;
	pausable: boolean;
}

/**
 * `GET /v1/items?cursor=&limit=&botId=`: items newest first, across all three sources. The first
 * page is what the page shows; pass `nextCursor` for older items.
 */
export interface ItemListResponse {
	items: ItemSummary[];
	nextCursor: string | null;
}

export interface ItemSessionResponse {
	conversation: Conversation;
}

export interface CreateItemRequest extends SendMessageRequest {
	/** Apply the selected model to the first turn. Omit to follow the Bot. */
	modelChoice?: string;
	effort?: import("../models/provider.ts").ModelEffort | null;
}

export interface CreateItemResponse extends ItemSessionResponse {
	item: ItemSummary;
}
