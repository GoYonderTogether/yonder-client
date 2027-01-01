import type { CustomConnectorId } from "./connectors.ts";
import type { CustomRecordContext, CustomRecordPreset } from "./records.ts";

/**
 * A connector the Bot wrote for the owner's own device (20261128-people-archive 03, 03b).
 *
 * The manifest is the contract between the device package and the server: the tools a call may
 * name and the events the package may report. The package itself stays on the device; only this
 * manifest and the entry file's SHA-256 travel, so the owner confirms what the Bot wrote by what it
 * can see: names, tool modes, and each event's level.
 */

export type CustomConnectorStatus = "pending" | "installed" | "needs_reauth" | "disabled" | "removed";

export type CustomToolMode = "query" | "act";

/** Source observations only. A package cannot assert a Yonder identity or a link decision. */
type PersonRole =
	| "peer"
	| "reply_to"
	| "mention"
	| "membership"
	| "author"
	| "forwarder"
	| "invited"
	| "attended"
	| "speaker"
	| "contact";
type PersonScope = "thread" | "account";

/** One tool the package exposes; it becomes the model tool `<slug>_<name>`. */
export interface CustomConnectorToolSpec {
	/** snake_case; prefixed with the slug into a tool name. */
	name: string;
	description: string;
	mode: CustomToolMode;
	/** JSON Schema with `additionalProperties: false`; the package parses the same arguments. */
	input: Record<string, unknown>;
}

/**
 * One event the package may report. Levels 2 and 3 are not accepted for a custom connector: 3 finds
 * the owner and 2 spends the background pool, and only the manifests we ship may do that. The card
 * states every level so the owner knows what will be recorded.
 */
export interface CustomConnectorEventSpec {
	/** Full text only for an explicitly declared private source with an authorized poll. */
	recordFormat?: "text";
	preset?: CustomRecordPreset;
	/** Bind stable record reconciliation to the source scope approved at installation. */
	recordIdentity?: { version: 1; scope: string };
	/** Private record polls may report only these roles and no wider identifier scope. */
	people?: { version: 1; roles: PersonRole[]; maxScope: PersonScope };
	level: 0 | 1;
	timeline: "direct" | "review" | "none";
	weight: 0 | 1 | 2 | 3;
	visibility: "private" | "public" | "secret";
	reason: string;
}

/** How the device polls the package's own entry for events. */
export interface CustomConnectorPollSpec {
	/** The package tool that returns `{events, cursor}`. */
	tool: string;
	/** Never below 30: a package must not drag the device down. */
	everySeconds: number;
	reason: string;
}

export interface CustomConnectorManifest {
	/** Confirmed by the owner on this device. Never accepted from a proposal. */
	allowWake?: boolean;
	/** The slug; the connector id is `custom:<slug>`. */
	id: string;
	name: string;
	description: string;
	/** An id in the client's icon registry (see 04). */
	brand: string;
	tools: CustomConnectorToolSpec[];
	events: Record<string, CustomConnectorEventSpec>;
	poll?: CustomConnectorPollSpec;
}

/** Scope bound to the proposal, independent of subsequent device manifest edits. */
export function customRecordScope(manifest: CustomConnectorManifest): { recordEvents?: string[] } {
	const recordEvents = Object.keys(manifest.events).filter((type) => manifest.events[type]?.recordFormat === "text");
	return recordEvents.length
		? {
				recordEvents: recordEvents.map((type) => {
					const { preset, people, recordIdentity } = manifest.events[type] ?? {};
					let base = preset ? `${type}:${preset}` : type;
					if (recordIdentity) base += `:identity-v${recordIdentity.version}:${recordIdentity.scope}`;
					return people
						? `${base}:people-v${people.version}:${people.maxScope}:${[...people.roles].sort().join(",")}`
						: base;
				}),
			}
		: {};
}

/** A custom connector as the owner's screens and the Bot read it. */
export interface CustomConnectorView {
	id: string;
	connectorId: CustomConnectorId;
	slug: string;
	deviceId: string;
	deviceName: string;
	status: CustomConnectorStatus;
	/** The confirmed entry hash's revision; a call names it and a late one is refused. */
	revision: number;
	entrySha256: string;
	manifest: CustomConnectorManifest;
	createdAt: string;
}

/** One event the device reports; the server deduplicates by `sourceId`. */
export interface CustomConnectorEventInput {
	sourceId: string;
	occurredAt: string;
	title: string;
	/** Compatibility excerpt for the timeline, limited to 2000 characters. */
	body: string;
	/** Private source copy. All events in a connector.record batch must supply one. */
	record?: { kind: "text"; text: string };
	/** Stable upstream key components for reconciling a change of record preset. */
	recordIdentity?: {
		version: 1;
		scope: string;
		nativeId: string;
		threadId: string;
		idScope: "thread" | "account";
		revision?: number;
	};
	context?: CustomRecordContext;
	/** Sender stays in context. Account-local IDs are still confined to this grant's connection. */
	people?: {
		version: 1;
		roles: { role: PersonRole; scope: PersonScope; actor: { id: string; name: string } }[];
	};
	/**
	 * Which of the manifest's declared event types this is. Required when the manifest declares more
	 * than one; a package that declares exactly one may omit it.
	 */
	type?: string;
	/** Names from the event, kept in the payload for the archive; matching to profiles is a later task. */
	participants?: string[];
	conversation?: string;
	/** Optional sender direction; unknown or non-enum values must not default to `"mine"`. */
	direction?: "mine" | "others" | "unknown";
}

/** A result must fit this; anything larger fails the call rather than filling the run's context. */
export const CUSTOM_CALL_RESULT_MAX_BYTES = 64 * 1024;
/** The server-side excerpt cap for an event body (03b: 2000 characters). */
export const CUSTOM_EVENT_BODY_MAX = 2000;
/** UTF-8 bytes per complete text. The serialized poll must still fit CUSTOM_CALL_RESULT_MAX_BYTES. */
export const CUSTOM_RECORD_TEXT_MAX_BYTES = 48 * 1024;
/** The slowest a package may be polled (03b: 30 seconds). */
export const CUSTOM_POLL_MIN_SECONDS = 30;

/** What a card shows for a custom connector the Bot proposed (03 §2). */
export interface CustomConnectorProposal {
	connectorId: CustomConnectorId;
	slug: string;
	manifest: CustomConnectorManifest;
	entrySha256: string;
	/**
	 * The revision this proposal confirms, and the one the device must name in `connector.custom.ready`.
	 * A first proposal is 1, the revision its new connection will have; a re-proposal after a hash
	 * change (`needs_reauth`) is the next revision of the same connection, so the device card cannot
	 * fall back to 1 and a stale confirmation is refused by the same check.
	 */
	revision: number;
	deviceId: string | null;
	deviceName: string | null;
}

/**
 * The server hands one tool call to the device that holds the package (03 §4). The entry runs
 * without a shell: its arguments arrive as JSON on stdin, its working directory is the package's,
 * and stdout is the JSON result. `revision` is the confirmed entry-hash revision, so a call written
 * for an old package cannot be executed against a newer one.
 */
export interface CustomCallRequest {
	callId: string;
	connectionId: string;
	revision: number;
	/** The manifest tool name, without the slug prefix. */
	tool: string;
	args: Record<string, unknown>;
	expiresAt: string;
}

/** The device's answer: one JSON value, or the package's own reason for failing. */
export type CustomCallResult =
	| { callId: string; ok: true; result: unknown }
	| { callId: string; ok: false; error: string };

/**
 * One batch the device reports from polling the package (03b). The server writes each event through
 * `recordEvent` and only then acknowledges the batch; the device keeps its cursor until then, so a
 * lost ack means the same events are sent again and the source-id upsert makes that harmless.
 */
export interface CustomEventBatch {
	/** Source service's last successful sync in Unix seconds, independent of the device poll time. */
	sourceSyncedAt?: number;
	/** A failed upstream sync in Unix seconds. Failures take precedence at equal timestamps. */
	sourceFailedAt?: number;
	/** A known history backlog, independent of whether more live records can be fetched. */
	historyPending?: boolean;
	connectionId: string;
	revision: number;
	batchId: string;
	events: CustomConnectorEventInput[];
}
