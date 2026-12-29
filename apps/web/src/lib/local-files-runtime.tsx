import { ApiError } from "@yonder/api-client";
import type {
	ClientEvent,
	ConnectorBrowserCapabilities,
	ConnectorCommand,
	ConnectorCommandResult,
	ConnectorGrant,
	ConnectorInstance,
	Conversation,
} from "@yonder/protocol";
import { keys, useConnectors, useData, useDataQueryClient } from "@yonder/ui-data";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { cancelAppleResource, readyAppleResourceGrants, writeAppleResourceGrant } from "./apple-resources.ts";
import { browserActivityKey, cancelBrowser, isBrowserCommand } from "./browser.ts";
import { isComputerAccessSuspended, sameSession } from "./computer-access.ts";
import { reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";
import { beginDeviceWork } from "./device-work.ts";
import { isForeground, subscribeForeground, subscribeNativeWindowFocus } from "./foreground.ts";
import {
	activateAppleConnectors,
	invokeLocalFiles,
	isAppleConnector,
	onLocalFilesChanged,
	resetAppleConnectors,
	useLocalFilesContext,
} from "./local-files.ts";
import { grantError } from "./local-files-errors.ts";
import { DESKTOP_OPERATIONS, runConnectorCommand, toConnectorErrorResult } from "./local-files-executors.ts";
import type { PendingCommand } from "./local-files-runtime-types.ts";
import { browserGrantMatches } from "./task-browser-connector.ts";
import { cancelShell, listenShellJobFinished, type ShellNotice } from "./terminal.ts";
import { beginTrayConnectorWork } from "./tray-bridge.ts";

/**
 * The main desktop webview provides local tools over its existing account socket. It also stores
 * the grants a `connector.grant.request` names: the user's tap on the card was the consent, so the
 * device writes its local grant library and reports readiness without a second Yonder dialog.
 *
 * Connection list refreshes leave this account, device and session's handlers running.
 */
export function LocalFilesRuntime({ files = true, apple = false }: { files?: boolean; apple?: boolean } = {}) {
	const { t } = useTranslation();
	const context = useLocalFilesContext();
	const { api, realtime, client } = useData();
	const query = useDataQueryClient();
	const activityLabel = useRef(t);
	activityLabel.current = t;
	const connectors = useConnectors({
		enabled: context !== null,
		apple,
		appleFiles: apple && !files,
		appleLocation: apple,
	});
	// `null` means the list has not loaded yet, which is not the same as having no connections.
	const connections = useMemo<Map<string, ConnectorInstance> | null>(
		() =>
			connectors.data
				? new Map(
						connectors.data.items
							.filter((connection) => connection.deviceId === context?.deviceId)
							.map((connection) => [connection.id, connection]),
					)
				: null,
		[connectors.data, context?.deviceId],
	);
	const connectionsRef = useRef(connections);
	connectionsRef.current = connections;
	const listKey = connections
		? [...connections.values()]
				.map((connection) => `${connection.id}:${connection.revision}`)
				.sort()
				.join("\n")
		: null;
	/** Set by the effect below: answer a list that changed since the last one answered for. */
	const syncListRef = useRef<(() => void) | null>(null);
	const answeredKey = useRef<string | null>(null);
	useEffect(() => {
		if (connections === null || listKey === null || listKey === answeredKey.current) return;
		answeredKey.current = listKey;
		syncListRef.current?.();
	}, [connections, listKey]);
	useEffect(() => {
		if (!context) return;
		let active = true;
		const pending = new Map<string, PendingCommand>();
		// Grants this runtime stored that the server's list has not shown yet. The list arrives a moment
		// later; a grant written now is reported ready without waiting for it.
		const written = new Map<string, ConnectorGrant>();
		const revoked = new Set<string>();
		let appleReady = new Set<string>();
		// A socket replay can follow a lost receipt. Remember IDs until the original
		// command expires, scoped to this session and without retaining any results.
		const seen = new Map<string, { deadline: number; mobilePhoto: boolean }>();
		const mobilePhotos = apple && !files;
		let photosSuspended = false;
		let mobileGrants: Awaited<ReturnType<typeof readyAppleResourceGrants>> = [];
		let readyAttempt = 0;
		let trayConversations: Promise<{ items: Conversation[] }> | undefined;
		const listedConnections = () => Array.from(connectionsRef.current?.values() ?? []);
		const listedGrant = (id: string) => connectionsRef.current?.get(id);
		const currentGrant = (id: string) => {
			const saved = written.get(id);
			const listed = listedGrant(id);
			return saved && (!listed || saved.revision > listed.revision) ? saved : listed;
		};
		const knownConnections = () => {
			const ids = new Set([...(connectionsRef.current?.keys() ?? []), ...written.keys()]);
			return Array.from(ids).flatMap((id) => {
				const grant = currentGrant(id);
				if (!grant || revoked.has(id) || (apple && isAppleConnector(grant.connectorId))) return [];
				return [{ id, revision: grant.revision }];
			});
		};
		const eligible = (id: string, revision: number) => !revoked.has(id) && currentGrant(id)?.revision === revision;
		const eligibleCapability = (command: ConnectorCommand, capability: "terminal" | "desktop") => {
			const grant = currentGrant(command.connectionId);
			return (
				command.connectorId === "computer-control" &&
				command.scope === "device" &&
				command.capabilities[capability] === true &&
				grant?.revision === command.revision &&
				grant.connectorId === command.connectorId &&
				grant.scope === command.scope &&
				grant.capabilities[capability] === true
			);
		};
		const eligibleApple = (command: ConnectorCommand) => {
			const item = listedGrant(command.connectionId);
			return (
				apple &&
				!revoked.has(command.connectionId) &&
				(files || isForeground()) &&
				command.deviceId === context.deviceId &&
				command.scope === "device" &&
				command.capabilities.fileTools === false &&
				command.capabilities.terminal !== true &&
				command.capabilities.browser !== true &&
				command.path === "" &&
				appleReady.has(`${command.connectionId}:${command.revision}`) &&
				item?.revision === command.revision &&
				item.connectorId === command.connectorId &&
				item.scope === command.scope &&
				item.capabilities.fileTools === false &&
				item.capabilities.terminal !== true &&
				item.capabilities.browser !== true
			);
		};
		const failRequest = (requestId: string, error: string, dispatchSeq?: number) =>
			api.failConnectorRequest(requestId, error, dispatchSeq).catch(() => {});

		// Report the connections the device can serve. On failure, send any waiting grant request its error too.
		const refreshReady = async (requestId?: string, dispatchSeq?: number) => {
			if (!active || realtime.status !== "open") return;
			if (connectionsRef.current === null && written.size === 0) return;
			const attempt = ++readyAttempt;
			const readyFiles = async () => {
				if (!files) return [];
				await invokeLocalFiles("local_files_activate", { context });
				if (!active) return [];
				return invokeLocalFiles<
					(ConnectorBrowserCapabilities & { id: string; revision: number; toolsVersion: number })[]
				>("local_files_ready", {
					context,
					connections: knownConnections(),
				});
			};
			const readyApple = async () => {
				if (!apple) return [];
				const listed = listedConnections()
					.filter(
						(item) =>
							!revoked.has(item.id) &&
							isAppleConnector(item.connectorId) &&
							item.scope === "device" &&
							!item.capabilities.fileTools,
					)
					.map(({ id, revision }) => ({ id, revision }));
				await activateAppleConnectors(context);
				if (!active || attempt !== readyAttempt) return [];
				if (files || isForeground()) {
					const grants = await readyAppleResourceGrants(context, listed);
					// Restore only this device's server binding. Native authorize checks the
					// existing OS permission without prompting, even on an unfocused Mac.
					const location = listedConnections().find(
						(item) => item.connectorId === "apple-location" && listed.some((entry) => entry.id === item.id),
					);
					if (location && !grants.some((entry) => entry.id === location.id)) {
						try {
							const policy = await api.deviceLocationPolicy(context.deviceId, AbortSignal.timeout(5000));
							if (
								active &&
								attempt === readyAttempt &&
								(files || isForeground()) &&
								eligible(location.id, location.revision) &&
								policy.current === true &&
								policy.connectionId === location.id &&
								policy.connectionRevision === location.revision
							) {
								await writeAppleResourceGrant(context, {
									connectorId: "apple-location",
									id: location.id,
									revision: location.revision,
								});
								if (active && attempt === readyAttempt && (files || isForeground()))
									return readyAppleResourceGrants(context, listed);
							}
						} catch {
							// Location availability must not invalidate unrelated grants.
						}
					}
					return grants;
				}
				// Suspend execution without treating a background transition as a revoked folder.
				await readyAppleResourceGrants(context, listed, true);
				return [];
			};
			const [fileResult, appleResult] = await Promise.allSettled([readyFiles(), readyApple()]);
			if (!active) return;
			if (requestId && fileResult.status === "rejected")
				void failRequest(requestId, grantError(fileResult.reason), dispatchSeq);
			if (attempt !== readyAttempt || realtime.status !== "open") return;
			const appleGrants = appleResult.status === "fulfilled" ? (appleResult.value ?? []) : [];
			if (mobilePhotos) {
				mobileGrants = listedConnections().some((item) => item.connectorId === "apple-photos") ? appleGrants : [];
				photosSuspended = !isForeground();
			}
			appleReady = new Set(appleGrants.map(({ id, revision }) => `${id}:${revision}`));
			realtime.send({
				type: "connector.ready",
				connections: [...(fileResult.status === "fulfilled" ? (fileResult.value ?? []) : []), ...appleGrants],
			});
		};

		const cancel = (state: PendingCommand) => {
			if (state.cancelled) return;
			state.cancelled = true;
			state.upload?.abort();
			state.tray?.finish();
			state.cancelNative();
		};

		const deliveries = new Map<string, ShellNotice & { abort: AbortController }>();
		const canReport = ({ connectionId, revision }: ShellNotice) => {
			const grant = currentGrant(connectionId);
			return (
				active &&
				!!client.accessToken &&
				eligible(connectionId, revision) &&
				grant?.connectorId === "computer-control" &&
				grant.capabilities.terminal === true &&
				!isComputerAccessSuspended(context, "terminal")
			);
		};
		const stopObsoleteReports = () => {
			for (const delivery of deliveries.values()) if (!canReport(delivery)) delivery.abort.abort();
		};

		// Settings and chat can finish native authorization in a different order from the server list.
		// Invalidate old work immediately, before a refetch or an upload can finish.
		const superseded = ({ connectionId, revision }: ConnectorGrant) =>
			revoked.has(connectionId) || (currentGrant(connectionId)?.revision ?? 0) > revision;
		const rememberGrant = (grant: ConnectorGrant) => {
			if (superseded(grant)) return false;
			const id = grant.connectionId;
			if (listedGrant(id)?.revision === grant.revision) written.delete(id);
			else written.set(id, grant);
			stopObsoleteReports();
			for (const state of pending.values()) {
				if (state.connectionId === id && state.revision !== grant.revision) cancel(state);
			}
			return true;
		};

		// Keep completed rounds for this session too. A replay after reconnect must not prompt again.
		const folderRounds = new Map<string, number>();
		const grant = async (requestId: string, grants: ConnectorGrant[], dispatchSeq?: number) => {
			if (!active) return;
			if (!files || grants.some((item) => apple && isAppleConnector(item.connectorId))) {
				void failRequest(requestId, "permission_denied", dispatchSeq);
				return;
			}
			const folder = grants.length === 1 && grants[0]?.connectorId === "local-files" && grants[0].scope === "folder";
			const round = dispatchSeq ?? 0;
			if (folder) {
				if (round <= (folderRounds.get(requestId) ?? -1)) return;
				folderRounds.set(requestId, round);
			}
			const current = () => active && (!folder || folderRounds.get(requestId) === round);
			// A brand-new request may precede its list entry. A known entry disappearing is a removal.
			const known = new Set(grants.map((item) => item.connectionId).filter((id) => currentGrant(id)));
			const removed = (id: string) => known.has(id) && !currentGrant(id);
			try {
				await invokeLocalFiles("local_files_activate", { context });
				for (const item of grants) {
					if (!current()) return;
					if (removed(item.connectionId) || superseded(item)) throw new Error("permission_denied");
					await invokeLocalFiles("local_files_authorize", {
						context,
						config: {
							id: item.connectionId,
							connectorId: item.connectorId,
							scope: item.scope,
							...(item.scope === "folder" ? { selectFolder: true, requestId } : {}),
							capabilities: item.capabilities,
							revision: item.revision,
						},
					});
					if (!current() || removed(item.connectionId) || !rememberGrant(item)) return;
				}
			} catch (error) {
				if (!active) return;
				const code = error instanceof Error ? error.message : String(error);
				const pickerError = folder && (code === "folder_selection_cancelled" || code === "folder_permission_denied");
				await failRequest(requestId, pickerError ? code : grantError(error), dispatchSeq);
				return;
			}
			await refreshReady(requestId, dispatchSeq);
		};

		const nativeCanceller = (command: ConnectorCommand): (() => void) => {
			if (command.connectorId?.startsWith("apple-")) return () => void cancelAppleResource(command.id).catch(() => {});
			if (command.operation === "shell" || command.operation === "shell_job")
				return () => void cancelShell(command.id).catch(() => {});
			if (isBrowserCommand(command.operation)) return () => void cancelBrowser(command.id).catch(() => {});
			if (files) return () => void invokeLocalFiles("local_files_cancel", { commandId: command.id }).catch(() => {});
			return () => {};
		};

		const execute = async (command: ConnectorCommand) => {
			if (!active || realtime.status !== "open" || pending.has(command.id)) return;
			const expiresAtMs = Date.parse(command.expiresAt);
			const now = Date.now();
			for (const [id, { deadline }] of seen) {
				if (deadline <= now && !pending.has(id)) seen.delete(id);
			}
			if (seen.has(command.id)) return;
			const mobilePhoto = mobilePhotos && command.connectorId === "apple-photos";
			if (Number.isFinite(expiresAtMs) && expiresAtMs > now)
				seen.set(command.id, { deadline: expiresAtMs, mobilePhoto });
			// The server handles loss of readiness as a disconnect. Don't report a user cancellation.
			if (mobilePhoto && (photosSuspended || !isForeground())) return;
			const appleCommand = command.connectorId?.startsWith("apple-") ?? false;
			const terminalCommand = !appleCommand && (command.operation === "shell" || command.operation === "shell_job");
			const desktopCommand = !appleCommand && DESKTOP_OPERATIONS.has(command.operation);
			const browserCommand = !appleCommand && isBrowserCommand(command.operation);
			const capability = terminalCommand
				? "terminal"
				: desktopCommand
					? "desktop"
					: browserCommand
						? "browser"
						: "fileTools";
			// Recheck the same authorization before starting, uploading and returning a result.
			const authorized = () => {
				if (appleCommand) return eligibleApple(command);
				if (!files || command.deviceId !== context.deviceId || !eligible(command.connectionId, command.revision))
					return false;
				if (command.scope === "device" && isComputerAccessSuspended(context, capability)) return false;
				if (terminalCommand) return eligibleCapability(command, "terminal");
				if (desktopCommand) return eligibleCapability(command, "desktop");
				return !browserCommand || browserGrantMatches(command, currentGrant(command.connectionId));
			};
			const state: PendingCommand = {
				cancelled: false,
				connectionId: command.connectionId,
				revision: command.revision,
				cancelNative: nativeCanceller(command),
			};
			pending.set(command.id, state);
			const work = { context, id: command.id, title: "", botName: "" };
			const finishWork = beginDeviceWork(work);
			try {
				let result: ConnectorCommandResult;
				if (!authorized()) result = { ok: false, error: "permission_denied" };
				else if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) result = { ok: false, error: "cancelled" };
				else {
					const { origin } = command;
					const readsOriginal = command.operation === "asset_original" || command.operation === "file_preview";
					const activity = activityLabel.current(
						`tray.connector.${appleCommand ? (command.operation.endsWith("_list") ? "list" : "read") : readsOriginal ? "read" : browserCommand ? browserActivityKey(command.operation) : command.operation}`,
					);
					work.title = terminalCommand ? activityLabel.current("connectors.terminal.name") : activity;
					const identify = (items: Conversation[] | undefined) => {
						const conversation = items?.find((item) => item.id === origin?.conversationId);
						const bot = conversation?.members.find(
							(member) => member.kind === "bot" && member.memberId === origin?.botId,
						);
						work.botName = bot?.displayName ?? "";
						const title = conversation?.title || (conversation?.kind === "direct" ? bot?.displayName : null);
						return conversation && bot && title
							? {
									botId: bot.memberId,
									botName: bot.displayName,
									botAvatarUrl: bot.avatarUrl ?? null,
									conversationId: conversation.id,
									conversationTitle: title,
									activity,
								}
							: null;
					};
					const cached = origin
						? identify(query.getQueryData<{ items: Conversation[] }>(keys.conversations.list())?.items)
						: null;
					if (files) state.tray = beginTrayConnectorWork(cached);
					if (files && origin && !cached) {
						trayConversations ??= api.conversations().finally(() => {
							trayConversations = undefined;
						});
						void trayConversations
							.then(({ items }) => {
								if (!active || state.cancelled || pending.get(command.id) !== state || realtime.status !== "open")
									return;
								const row = identify(items);
								if (row) state.tray?.attribute(row);
							})
							.catch(() => {});
					}
					try {
						result = await runConnectorCommand({
							api,
							context,
							command,
							state,
							expiresAtMs,
							stillAllowed: () =>
								active && !state.cancelled && realtime.status === "open" && expiresAtMs > Date.now() && authorized(),
						});
					} catch (error) {
						result = toConnectorErrorResult(error);
					}
				}
				if (result.ok && (expiresAtMs <= Date.now() || !authorized())) result = { ok: false, error: "cancelled" };
				if (appleCommand && !result.ok && result.error === "permission_denied") void refreshReady();
				if (active && !state.cancelled && realtime.status === "open") {
					if (!result.ok && result.error !== "cancelled") reportDeviceDiagnostic("connector_call_failed", result.error);
					if (work.title) work.title = activityLabel.current("tray.connector.report");
					state.tray?.update(work.title);
					state.upload ??= new AbortController();
					await api.submitConnectorResult(command.id, result, {
						signal: state.upload.signal,
						expiresAt: expiresAtMs,
						stillAllowed: () => active && !state.cancelled && realtime.status === "open" && authorized(),
					});
				}
			} catch {
				// The server owns the deadline and rejects receipts after cancellation or expiry.
			} finally {
				state.tray?.finish();
				pending.delete(command.id);
				finishWork();
			}
		};

		const stopEvents = realtime.subscribeEvents((event) => {
			if (event.type === "connector.command") void execute(event.command);
			else if (event.type === "connector.grant.request") void grant(event.requestId, event.grants, event.dispatchSeq);
			else if (event.type === "connector.command.cancelled") {
				const state = pending.get(event.commandId);
				if (state) cancel(state);
			}
		});
		const stopStatus = realtime.subscribe(() => {
			if (realtime.status !== "open") {
				photosSuspended = true;
				for (const state of pending.values()) cancel(state);
			}
			void refreshReady();
		});
		const stopGrants = onLocalFilesChanged((connectionId, saved) => {
			if (saved) {
				if (!files || !sameSession(context, saved.context)) return;
				if (!rememberGrant(saved.grant)) return;
			}
			if (connectionId) {
				revoked.add(connectionId);
				written.delete(connectionId);
				stopObsoleteReports();
				for (const state of pending.values()) {
					if (state.connectionId === connectionId) cancel(state);
				}
			}
			void refreshReady();
		});
		const foregroundChanged = () => {
			if (mobilePhotos && !isForeground() && !photosSuspended) {
				photosSuspended = true;
				for (const [id, state] of pending) if (seen.get(id)?.mobilePhoto) cancel(state);
				// A fast resume can supersede the asynchronous native suspension. Withdraw
				// Photos now while leaving other connectors on their normal refresh path.
				const otherGrants = mobileGrants.filter(
					({ id, revision }) => eligible(id, revision) && listedGrant(id)?.connectorId !== "apple-photos",
				);
				if (otherGrants.length !== mobileGrants.length && realtime.status === "open")
					realtime.send({ type: "connector.ready", connections: otherGrants });
			}
			void refreshReady();
		};
		const stopForeground = files || apple ? subscribeForeground(foregroundChanged) : undefined;
		const stopNativeFocus = files || apple ? subscribeNativeWindowFocus(() => void refreshReady()) : undefined;
		// Jobs survive the socket and app. Never retain the command or log in a retry queue.
		const legacySent = new Map<string, number>();
		const deliver = async (notice: ShellNotice) => {
			const { jobId, connectionId, revision } = notice;
			if (!canReport(notice) || deliveries.has(jobId) || (legacySent.get(jobId) ?? 0) > Date.now()) return;
			const abort = new AbortController();
			deliveries.set(jobId, { jobId, connectionId, revision, abort });
			const args = { context, jobId, connectionId, revision };
			const valid = () => !abort.signal.aborted && canReport(notice);
			try {
				const checkSession = client.captureSession();
				checkSession();
				const report = await invokeLocalFiles<Extract<ClientEvent, { type: "shell.job.finished" }>>(
					"shell_job_notice",
					args,
				);
				checkSession();
				if (!valid() || report.connectionId !== connectionId || report.jobId !== jobId) return;
				let delivered: boolean;
				try {
					const response = await api.submitShellJob(
						{ ...report, revision },
						AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
					);
					if (response?.ok !== true) return;
					delivered = true;
				} catch (error) {
					checkSession();
					if (!valid() || !(error instanceof ApiError)) return;
					if (error.status === 404 && (legacySent.has(jobId) || (realtime.status === "open" && realtime.send(report))))
						legacySent.set(jobId, Date.now() + 60000);
					if (error.status !== 410 && error.status !== 400) return;
					delivered = false;
				}
				checkSession();
				if (valid()) {
					await invokeLocalFiles("shell_job_notice", { ...args, delivered });
					legacySent.delete(jobId);
				}
			} catch {
				// An unconfirmed delivery stays in jobs.json for the next native tick.
			} finally {
				deliveries.delete(jobId);
			}
		};
		let stopShell: (() => void) | undefined;
		if (files)
			void listenShellJobFinished((notice) => void deliver(notice))
				.then((stop) => {
					if (active) stopShell = stop;
					else stop();
				})
				.catch(() => {});
		syncListRef.current = () => {
			for (const [id, grant] of written) {
				if (!listedGrant(id) || currentGrant(id) !== grant) written.delete(id);
			}
			for (const state of pending.values()) {
				if (!eligible(state.connectionId, state.revision)) cancel(state);
			}
			stopObsoleteReports();
			void refreshReady();
		};
		void refreshReady();
		return () => {
			active = false;
			stopObsoleteReports();
			syncListRef.current = null;
			for (const state of pending.values()) cancel(state);
			stopEvents();
			stopStatus();
			stopGrants();
			stopForeground?.();
			stopNativeFocus?.();
			stopShell?.();
			if (apple) void resetAppleConnectors(context).catch(() => {});
			realtime.send({ type: "connector.ready", connections: [] });
		};
	}, [api, context, realtime, client, query, files, apple]);
	return null;
}
