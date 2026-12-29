import {
	androidOperationAllowed,
	type ConnectorCommand,
	type ConnectorCommandResult,
	isAndroidConnector,
} from "@yonder/protocol";
import { useConnectors, useData } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import {
	cancelAndroidResource,
	executeAndroidResource,
	readyAndroidGrants,
	revokeAndroidGrant,
} from "./android-resources.ts";
import { commandReplayGuard } from "./connector-command.ts";
import { reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";
import { beginDeviceWork } from "./device-work.ts";
import { isForeground, subscribeForeground } from "./foreground.ts";
import { onLocalFilesChanged, useLocalFilesContext } from "./local-files.ts";
import { toConnectorErrorResult } from "./local-files-executors.ts";

export { androidResourcesSupported } from "./android-resources.ts";

export function AndroidResourcesRuntime() {
	const context = useLocalFilesContext();
	const { api, realtime } = useData();
	const listed = useConnectors({ enabled: context !== null, android: true }).data?.items;
	const list = useRef(listed);
	const refresh = useRef<() => void>(() => {});
	useEffect(() => {
		list.current = listed;
		refresh.current();
	}, [listed]);

	useEffect(() => {
		if (!context) return;
		let active = true;
		let generation = 0;
		let ready = new Map<string, number>();
		let previous = new Set<string>();
		const pending = new Map<string, AbortController>();
		const claim = commandReplayGuard();
		const refreshReady = async () => {
			const now = ++generation;
			const current = (list.current ?? []).flatMap((row) => {
				const { id, revision, connectorId } = row;
				return row.deviceId === context.deviceId && row.scope === "device" && isAndroidConnector(connectorId)
					? [{ id, revision, connectorId }]
					: [];
			});
			if (list.current !== undefined) {
				const live = new Set(current.map(({ id }) => id));
				for (const id of previous) if (!live.has(id)) void revokeAndroidGrant(context, id).catch(() => {});
				previous = live;
			}
			const connections =
				isForeground() && realtime.status === "open" ? await readyAndroidGrants(context, current).catch(() => []) : [];
			if (!active || now !== generation) return;
			ready = new Map(connections.map(({ id, revision }) => [id, revision]));
			if (realtime.status === "open") realtime.send({ type: "connector.ready", connections });
		};
		refresh.current = () => void refreshReady();

		const eligible = (command: ConnectorCommand) =>
			ready.get(command.connectionId) === command.revision &&
			command.deviceId === context.deviceId &&
			command.scope === "device" &&
			isForeground() &&
			(list.current ?? []).some(
				(row) =>
					row.id === command.connectionId &&
					row.revision === command.revision &&
					row.connectorId === command.connectorId,
			);
		const execute = async (command: ConnectorCommand) => {
			if (!active || realtime.status !== "open" || pending.has(command.id)) return;
			const expiresAt = Date.parse(command.expiresAt);
			if (!claim(command.id, expiresAt)) return;
			const state = new AbortController();
			pending.set(command.id, state);
			const finishWork = beginDeviceWork();
			try {
				let result: ConnectorCommandResult = { ok: false, error: "permission_denied" };
				if (eligible(command) && Number.isFinite(expiresAt) && expiresAt > Date.now()) {
					try {
						result = { ok: true, result: await executeAndroidResource(context, command, expiresAt) };
					} catch (error) {
						result = toConnectorErrorResult(error);
					}
				}
				const clockRequest = command.operation === "android_clock_alarm" || command.operation === "android_clock_timer";
				if (result.ok && !clockRequest && !eligible(command)) result = { ok: false, error: "cancelled" };
				if (!result.ok && result.error === "permission_denied") void refreshReady();
				if (active && !state.signal.aborted && expiresAt > Date.now() && realtime.status === "open") {
					if (!result.ok && result.error !== "cancelled") reportDeviceDiagnostic("connector_call_failed", result.error);
					await api.submitConnectorResult(command.id, result, {
						signal: state.signal,
						expiresAt,
						stillAllowed: () => active && realtime.status === "open" && eligible(command),
					});
				}
			} catch {
				// The server owns expiry and discards results after a grant or command is cancelled.
			} finally {
				pending.delete(command.id);
				finishWork();
			}
		};
		const stopEvents = realtime.subscribeEvents((event) => {
			if (
				event.type === "connector.command" &&
				isAndroidConnector(event.command.connectorId) &&
				androidOperationAllowed(event.command.connectorId, event.command.operation)
			)
				void execute(event.command);
			if (event.type === "connector.command.cancelled") {
				const state = pending.get(event.commandId);
				if (state) {
					state.abort();
					void cancelAndroidResource(event.commandId).catch(() => {});
				}
			}
		});
		const stopStatus = realtime.subscribe(() => {
			if (realtime.status !== "open")
				for (const [id, state] of pending) {
					state.abort();
					void cancelAndroidResource(id).catch(() => {});
				}
			void refreshReady();
		});
		const stopForeground = subscribeForeground(() => void refreshReady());
		const stopGrants = onLocalFilesChanged((id) => {
			if (id) ready.delete(id);
			void refreshReady();
		});
		void refreshReady();
		return () => {
			active = false;
			refresh.current = () => {};
			stopEvents();
			stopStatus();
			stopForeground();
			stopGrants();
			for (const [id, state] of pending) {
				state.abort();
				void cancelAndroidResource(id).catch(() => {});
			}
			realtime.send({ type: "connector.ready", connections: [] });
		};
	}, [api, context, realtime]);
	return null;
}
