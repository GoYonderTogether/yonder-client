import type { Goal } from "./goals.ts";
import type { Schedule } from "./schedule.ts";

/**
 * The watch tab: what keeps running in the background, in one read (tasks-redesign SPEC §3.1).
 *
 * A watch is not an item. A connector's daily check, a recurring plan and a long-running goal each
 * have their own page and their own quiet state; this is the one list that shows them without
 * turning any of it into task-stream noise.
 */
export interface ConnectorWatchItem {
	connectorId: string;
	brand?: string;
	name: string;
	deviceId: string | null;
	deviceName: string | null;
	online: boolean;
	/** quiet: running normally; syncing: a pass is importing; paused: waiting on a device; idle: no first pass yet. */
	status: "quiet" | "syncing" | "paused" | "idle";
	lastCheckedAt: string | null;
	lastCheckOutcome: "no_change" | "enqueued" | "device_offline" | "error" | null;
	lastCheckCount: number;
	/** The background import session, opened only when the owner asks to see its history. */
	sessionId: string | null;
}

/** A plan's current private record source. Its scheduled result and its source's
 * timestamps are independent. Unknown receipts remain null on older installations. */
export interface ScheduledRecordBinding {
	scheduleId: string;
	scheduleVersion: number;
	/** True only when the plan may report findings but cannot act on the original instruction. */
	reportOnly?: boolean;
	goalId: string | null;
	connectorId: string;
	connectionId: string;
	deviceId: string;
	revision: number;
	name: string;
	brand?: string;
	baselineReady: boolean;
	lastPollAt: string | null;
	pollFailed: boolean | null;
	pollCount: number | null;
	sourceSyncedAt: string | null;
	sourceFailedAt: string | null;
	historyPending: boolean | null;
}

export interface WatchesResponse {
	/** The connectors that keep watching a source: Apple Notes, Calendar, Reminders, Photos. */
	connectors: ConnectorWatchItem[];
	/** Present when the server can attest to the selected sources on these plans. */
	recordBindings?: ScheduledRecordBinding[];
	/** The plans that run on their own schedule, non-once and not archived. */
	schedules: Schedule[];
	/** The goals still being followed, excluding system goals and proposals. */
	goals: Goal[];
}
