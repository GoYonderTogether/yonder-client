/**
 * The device side of a Bot-written connector package (20261128-people-archive 03, 03b).
 *
 * The server dispatches `connector.custom.call` to one session of this device and expects
 * `connector.custom.result`; the same socket carries each polled `connector.event` batch and the
 * server's `connector.event.ack`. This runtime bridges those messages to the native commands:
 *
 * * it answers a call it cannot accept with a fixed reason before any entry runs, so the server
 *   settles the tool call instead of waiting out its own deadline;
 * * it forwards every native answer exactly once and never puts a package's own text on the wire;
 * * it tells the shell which connections poll, then asks for one poll per `everySeconds`;
 * * it passes each polled batch on as it arrives, and lets the shell keep the cursor until the ack.
 *
 * It renders nothing and runs only in the main window of a desktop build.
 */
import type { ClientEvent, ConnectorInstance, CustomCallRequest, ServerEvent } from "@yonder/protocol";
import { useConnectors, useData } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { prepareRecordImages } from "./custom-record-images.ts";
import { connectorDiagnosticCode, reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";
import { beginDeviceWork } from "./device-work.ts";
import { isTauri } from "./keychain.ts";
import { invokeLocalFiles, useLocalFilesContext } from "./local-files.ts";

/** The shell's answer to one call: a JSON value, or one of its fixed refusal codes. */
export type CustomCallReply = { ok: true; result: unknown } | { ok: false; error: string };

/** One package this session may poll, and the interval the shell read from its manifest. */
export interface CustomPollTarget {
	connectorId: string;
	connectionId: string;
	revision: number;
}

/** What `custom_connector_poll` answers: connections that may poll and those blocked by a hash. */
export interface CustomPollReport {
	installed: { connectionId: string; revision: number; everySeconds: number | null }[];
	blocked: string[];
	ready?: CustomReadyNotice[];
}

/** The shell's pagination hint stays on this device. Only the batch travels on the socket. */
export type CustomEventNotice = Extract<ClientEvent, { type: "connector.event" | "connector.record" }> & {
	truncated?: boolean;
};

/** What the shell emits when a ready report was written after a card's confirmation. */
export type CustomReadyNotice = Extract<ClientEvent, { type: "connector.custom.ready" }>;

export function customConnectorsSupported(): boolean {
	return isTauri() && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

/**
 * Whether one `connector.custom.call` may reach the shell: it names a live connection of this
 * device whose connector id is `custom:<slug>`, at the revision that connection stands at, and it
 * has not expired. Anything else is answered `permission_denied` without running an entry; the
 * shell re-checks the same facts against its stored grant and the entry's hash.
 */
export function customCallEligible(
	call: CustomCallRequest,
	connections: readonly ConnectorInstance[],
	deviceId: string,
	now = Date.now(),
): boolean {
	const connection = connections.find((item) => item.id === call.connectionId && item.deviceId === deviceId);
	if (!connection?.connectorId.startsWith("custom:")) return false;
	if (connection.revision !== call.revision) return false;
	const expires = Date.parse(call.expiresAt);
	return Number.isFinite(expires) && now < expires;
}

/** The wire message for one shell answer. It never carries the package's entry hash or its slug. */
export function customResultMessage(
	callId: string,
	reply: CustomCallReply,
): Extract<ClientEvent, { type: "connector.custom.result" }> {
	return reply.ok
		? { type: "connector.custom.result", callId, ok: true, result: reply.result }
		: { type: "connector.custom.result", callId, ok: false, error: reply.error };
}

/** A native refusal's code; anything that is not an `error` code shape becomes a fixed generic. */
export function refusalCode(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error);
	return /^[a-z][a-z_]{1,39}$/.test(text) ? text : "operation_failed";
}

/** The shell can reject collection either as a structured result or by throwing. */
function pollDiagnostic(error: unknown) {
	const code = error instanceof Error ? error.message : error;
	if (code === "needs_reauth") return "permission_denied";
	if (code === "entry_unavailable") return "unavailable";
	if (
		code === "poll_failed" ||
		code === "invalid_result" ||
		code === "batch_too_large" ||
		(typeof code === "string" && code.startsWith("invalid_record"))
	)
		return "read_failed";
	return connectorDiagnosticCode(code) ?? "operation_failed";
}

/** A batch id: unique per poll, bounded, and made only of ids and a short salt. */
export function newBatchId(connectionId: string, now = Date.now()): string {
	const salt = Math.floor(Math.random() * 0x10000)
		.toString(16)
		.padStart(4, "0");
	return `${connectionId}-${now.toString(36)}-${salt}`;
}

/** Poll intervals the shell reported, keyed by connection id; `null` means "do not poll". */
export function pollIntervals(report: CustomPollReport): Map<string, number | null> {
	return new Map(report.installed.map((row) => [row.connectionId, row.everySeconds]));
}

export function CustomConnectorsRuntime(): null {
	const { api, realtime } = useData();
	const context = useLocalFilesContext();
	const connectors = useConnectors({ enabled: context !== null });
	const connectionsRef = useRef<readonly ConnectorInstance[]>([]);
	connectionsRef.current = connectors.data?.items ?? [];
	const deviceId = context?.deviceId;
	const pollTargets = JSON.stringify(
		connectionsRef.current
			.filter((item) => item.deviceId === deviceId && item.connectorId.startsWith("custom:"))
			.map(({ connectorId, id, revision }): CustomPollTarget => ({ connectorId, connectionId: id, revision }))
			.sort((a, b) => a.connectionId.localeCompare(b.connectionId)),
	);

	useEffect(() => {
		if (!context || !deviceId) return;
		let active = true;
		const uploads = new AbortController();
		const running = new Set<string>();
		const timers = new Map<string, ReturnType<typeof setTimeout>>();
		const plan = new Map<string, number | null>();
		const collecting = new Set<string>();
		const continuation = new Map<string, string>();
		const pageCounts = new Map<string, number>();
		const targets: CustomPollTarget[] = JSON.parse(pollTargets);

		const invoke = (command: string, args: Record<string, unknown>) => invokeLocalFiles(command, { context, ...args });

		const collect = async (connectionId: string) => {
			if (!active || realtime.status !== "open" || collecting.has(connectionId)) return;
			collecting.add(connectionId);
			continuation.delete(connectionId);
			const batchId = newBatchId(connectionId);
			const revision = targets.find((c) => c.connectionId === connectionId)?.revision;
			const report = (pollOutcome: "quiet" | "failed", receipt?: object) => {
				if (active && realtime.status === "open" && revision)
					realtime.send({
						type: "connector.event",
						connectionId,
						revision,
						batchId,
						events: [],
						pollOutcome,
						...(receipt && "sourceSyncedAt" in receipt && typeof receipt.sourceSyncedAt === "number"
							? { sourceSyncedAt: receipt.sourceSyncedAt }
							: {}),
						...(receipt && "sourceFailedAt" in receipt && typeof receipt.sourceFailedAt === "number"
							? { sourceFailedAt: receipt.sourceFailedAt }
							: {}),
						...(receipt && "historyPending" in receipt && typeof receipt.historyPending === "boolean"
							? { historyPending: receipt.historyPending }
							: {}),
					});
			};
			const failed = (reason: unknown) => {
				report("failed");
				if (active) reportDeviceDiagnostic("connector_poll_failed", pollDiagnostic(reason));
			};
			try {
				const result = await invoke("custom_connector_collect", { connectionId, batchId });
				if (result && typeof result === "object") {
					if ("blocked" in result) failed(result.blocked);
					else if ("error" in result) failed(result.error);
					else if ("emitted" in result && result.emitted === null) report("quiet", result);
				}
			} catch (error) {
				failed(error);
			}
			collecting.delete(connectionId);
			if (!timers.has(connectionId)) schedule(connectionId);
		};

		const schedule = (connectionId: string, nextPage = false) => {
			timers.get(connectionId) && clearTimeout(timers.get(connectionId));
			timers.delete(connectionId);
			if (!active) return;
			const every = plan.get(connectionId);
			if (!every) return;
			timers.set(
				connectionId,
				setTimeout(
					() => {
						timers.delete(connectionId);
						if (!nextPage) pageCounts.delete(connectionId);
						void collect(connectionId);
					},
					nextPage ? 250 : every * 1000,
				),
			);
		};

		const sync = async () => {
			try {
				const report = await invokeLocalFiles<CustomPollReport>("custom_connector_poll", {
					context,
					connections: targets,
				});
				if (!active) return;
				if (realtime.status === "open") for (const ready of report.ready ?? []) realtime.send(ready);
				const next = pollIntervals(report);
				for (const [connectionId, every] of plan) {
					if (next.get(connectionId) !== every) {
						if (timers.get(connectionId)) clearTimeout(timers.get(connectionId));
						timers.delete(connectionId);
					}
				}
				plan.clear();
				for (const [connectionId, every] of next) plan.set(connectionId, every);
				for (const connectionId of plan.keys()) {
					if (!timers.has(connectionId) && !collecting.has(connectionId)) schedule(connectionId);
				}
			} catch {
				// The shell may not have the list yet; the next socket status change asks again.
			}
		};

		const call = async (request: CustomCallRequest) => {
			if (running.has(request.callId)) return;
			if (!customCallEligible(request, connectionsRef.current, deviceId)) {
				realtime.send(customResultMessage(request.callId, { ok: false, error: "permission_denied" }));
				return;
			}
			running.add(request.callId);
			const title = connectionsRef.current.find((item) => item.id === request.connectionId)?.name;
			const finishWork = beginDeviceWork({ context, id: request.callId, title });
			try {
				const reply = await invokeLocalFiles<CustomCallReply>("custom_connector_execute", { context, call: request });
				if (active) {
					if (!reply.ok) reportDeviceDiagnostic("connector_call_failed", reply.error);
					realtime.send(customResultMessage(request.callId, reply));
				}
			} catch (error) {
				if (active) {
					const code = refusalCode(error);
					reportDeviceDiagnostic("connector_call_failed", code);
					realtime.send(customResultMessage(request.callId, { ok: false, error: code }));
				}
			} finally {
				finishWork();
				running.delete(request.callId);
			}
		};

		const ack = (connectionId: string, batchId: string) => {
			void invoke("custom_connector_ack", { connectionId, batchId })
				.then((committed) => {
					if (committed !== true || continuation.get(connectionId) !== batchId || !active) return;
					continuation.delete(connectionId);
					// Only drain confirmed pages. Cap one burst at 128 pages (8 MiB), then honor the poll interval.
					const count = (pageCounts.get(connectionId) ?? 0) + 1;
					pageCounts.set(connectionId, count);
					if (count < 128 && realtime.status === "open") schedule(connectionId, true);
				})
				.catch(() => {});
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (event.type === "connector.custom.call") void call(event.call);
			else if (event.type === "connector.event.ack") ack(event.connectionId, event.batchId);
		});

		let stopBatches: (() => void) | undefined;
		let stopReady: (() => void) | undefined;
		void import("@tauri-apps/api/event")
			.then(({ listen }) =>
				Promise.all([
					listen<CustomEventNotice>("custom-connector-event", async ({ payload }) => {
						if (!active || realtime.status !== "open") return;
						const { truncated, ...batch } = payload;
						if (batch.type === "connector.record") {
							if (!targets.some((t) => t.connectionId === batch.connectionId && t.revision === batch.revision)) return;
							if (batch.events.some((e) => e.context)) {
								try {
									await prepareRecordImages(batch.connectionId, batch.events, api.uploadAttachment, uploads.signal);
								} catch {
									if (active && realtime.status === "open")
										realtime.send({
											type: "connector.event",
											connectionId: batch.connectionId,
											revision: batch.revision,
											batchId: batch.batchId,
											events: [],
											pollOutcome: "failed",
										});
									return;
								}
								if (!active || realtime.status !== "open") return;
							}
							if (truncated) continuation.set(batch.connectionId, batch.batchId);
						}
						realtime.send(batch);
					}),
					listen<CustomReadyNotice>("custom-connector-ready", ({ payload }) => {
						if (active && realtime.status === "open") realtime.send(payload);
					}),
				]),
			)
			.then(([batches, ready]) => {
				if (active) {
					stopBatches = batches;
					stopReady = ready;
				} else {
					batches();
					ready();
				}
			})
			.catch(() => {});

		// One socket status change is enough to re-read the plan: a reconnect may have missed an
		// ack, and a package added while this device was offline starts polling here too. A socket
		// that closed is the cancel signal for every call in flight: the server can no longer take
		// the result, so the entry must not keep running (03b's cancel rule).
		const stopStatus = realtime.subscribe(() => {
			if (!active) return;
			if (realtime.status === "open") void sync();
			else for (const callId of running) void invoke("custom_connector_cancel", { callId }).catch(() => {});
		});
		void sync();

		return () => {
			active = false;
			uploads.abort();
			for (const callId of running) void invoke("custom_connector_cancel", { callId }).catch(() => {});
			for (const timer of timers.values()) clearTimeout(timer);
			timers.clear();
			stopEvents();
			stopStatus();
			stopBatches?.();
			stopReady?.();
		};
	}, [api, context, deviceId, realtime, pollTargets]);

	return null;
}
