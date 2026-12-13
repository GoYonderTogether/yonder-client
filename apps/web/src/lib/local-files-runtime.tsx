import type {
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
import {
	cancelAppleResource,
	executeAppleResource,
	executeAppleResourceFile,
	readyAppleResourceGrants,
} from "./apple-resources.ts";
import { browserActivityKey, browserEligible, cancelBrowser, executeBrowser, isBrowserCommand } from "./browser.ts";
import { executeDesktop } from "./desktop.ts";
import { reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";
import { beginDeviceWork } from "./device-work.ts";
import { isForeground, subscribeForeground, subscribeNativeWindowFocus } from "./foreground.ts";
import { executeLocalFilePreview } from "./local-file-preview.ts";
import {
	activateAppleConnectors,
	invokeLocalFiles,
	isAppleConnector,
	onLocalFilesChanged,
	resetAppleConnectors,
	useLocalFilesContext,
} from "./local-files.ts";
import { CONNECTOR_ERRORS, grantError } from "./local-files-errors.ts";
import type { PendingCommand } from "./local-files-runtime-types.ts";
import { cancelShell, executeShell, listenShellJobFinished } from "./terminal.ts";
import { beginTrayConnectorWork } from "./tray-bridge.ts";

const DESKTOP_OPERATIONS = new Set(["desktop_windows", "desktop_ax", "desktop_shot", "desktop_input"]);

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
	const { api, realtime } = useData();
	const query = useDataQueryClient();
	const activityLabel = useRef(t);
	activityLabel.current = t;
	const connectors = useConnectors({ enabled: context !== null, apple });
	// `null` means the list has not loaded yet, which is not the same as having no connections.
	const connections = useMemo<ConnectorInstance[] | null>(
		() =>
			connectors.data ? connectors.data.items.filter((connection) => connection.deviceId === context?.deviceId) : null,
		[connectors.data, context?.deviceId],
	);
	const connectionsRef = useRef(connections);
	connectionsRef.current = connections;
	const listKey = connections
		? connections
				.map((connection) => `${connection.id}:${connection.revision}`)
				.sort()
				.join("\n")
		: null;
	/** Set by the effect below: answer a list that changed since the last one answered for. */
	const syncListRef = useRef<((listed: ConnectorInstance[]) => void) | null>(null);
	const answeredKey = useRef<string | null>(null);
	useEffect(() => {
		if (connections === null || listKey === null || listKey === answeredKey.current) return;
		answeredKey.current = listKey;
		syncListRef.current?.(connections);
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
		let readyAttempt = 0;
		let trayConversations: Promise<{ items: Conversation[] }> | undefined;
		const knownConnections = () =>
			[
				...new Map([
					...(connectionsRef.current ?? [])
						.filter((item) => !apple || !isAppleConnector(item.connectorId))
						.map((item) => [item.id, item.revision] as const),
					...Array.from(written, ([id, grant]) => [id, grant.revision] as const),
				]),
			]
				.filter(([id]) => !revoked.has(id))
				.map(([id, revision]) => ({ id, revision }));
		const eligible = (connectionId: string) =>
			!revoked.has(connectionId) &&
			(written.has(connectionId) || (connectionsRef.current ?? []).some((item) => item.id === connectionId));
		/**
		 * A terminal or desktop command is for one `computer-control` connection whose grant carries
		 * that capability, for this device. Like the runtime's other checks it is a second look in
		 * front of `shell_execute` / `desktop_execute`, which re-check the stored grant: the webview
		 * may be one list refresh stale.
		 */
		const eligibleCapability = (command: ConnectorCommand, capability: "terminal" | "desktop") =>
			files &&
			!revoked.has(command.connectionId) &&
			command.deviceId === context.deviceId &&
			command.connectorId === "computer-control" &&
			command.scope === "device" &&
			command.capabilities[capability] === true &&
			(written.has(command.connectionId) ||
				(connectionsRef.current ?? []).some(
					(item) =>
						item.id === command.connectionId &&
						item.revision === command.revision &&
						item.connectorId === "computer-control" &&
						item.capabilities[capability] === true,
				));
		const eligibleTerminal = (command: ConnectorCommand) => eligibleCapability(command, "terminal");
		const eligibleDesktop = (command: ConnectorCommand) => eligibleCapability(command, "desktop");
		const eligibleApple = (command: ConnectorCommand) =>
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
			(connectionsRef.current ?? []).some(
				(item) =>
					item.id === command.connectionId &&
					item.revision === command.revision &&
					item.connectorId === command.connectorId &&
					item.scope === command.scope &&
					item.capabilities.fileTools === false &&
					item.capabilities.terminal !== true &&
					item.capabilities.browser !== true,
			);
		const eligibleBrowser = (command: ConnectorCommand) =>
			files &&
			browserEligible(command, {
				deviceId: context.deviceId,
				revoked,
				written,
				granted: connectionsRef.current ?? [],
			});
		const failRequest = (requestId: string, error: string, dispatchSeq?: number) =>
			api.failConnectorRequest(requestId, error, dispatchSeq).catch(() => {});
		// Report the connections the device can serve. On failure, send any waiting grant request its error too.
		const refreshReady = async (requestId?: string, dispatchSeq?: number) => {
			if (!active || realtime.status !== "open") return;
			// Before the list has loaded nothing can be vouched for; an empty answer would mark this
			// device's existing connections offline. Grants written by this runtime are known already.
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
				const listed = (connectionsRef.current ?? [])
					.filter(
						(item) =>
							!revoked.has(item.id) &&
							isAppleConnector(item.connectorId) &&
							item.scope === "device" &&
							!item.capabilities.fileTools,
					)
					.map(({ id, revision }) => ({ id, revision }));
				await activateAppleConnectors(context);
				return active && attempt === readyAttempt
					? readyAppleResourceGrants(context, files || isForeground() ? listed : [])
					: [];
			};
			const [fileResult, appleResult] = await Promise.allSettled([readyFiles(), readyApple()]);
			if (!active) return;
			if (requestId && fileResult.status === "rejected")
				void failRequest(requestId, grantError(fileResult.reason), dispatchSeq);
			if (attempt !== readyAttempt || realtime.status !== "open") return;
			const appleGrants = appleResult.status === "fulfilled" ? (appleResult.value ?? []) : [];
			appleReady = new Set(appleGrants.map(({ id, revision }) => `${id}:${revision}`));
			realtime.send({
				type: "connector.ready",
				connections: [...(fileResult.status === "fulfilled" ? (fileResult.value ?? []) : []), ...appleGrants],
			});
		};
		/**
		 * Store each grant the server dispatched here, then report readiness once. One failed grant
		 * fails the whole request with its real code: a partly stored set must not look ready to the Bot.
		 */
		const grant = async (requestId: string, grants: ConnectorGrant[], dispatchSeq?: number) => {
			if (!active) return;
			if (!files || grants.some((item) => apple && isAppleConnector(item.connectorId))) {
				void failRequest(requestId, "permission_denied", dispatchSeq);
				return;
			}
			try {
				await invokeLocalFiles("local_files_activate", { context });
				for (const item of grants) {
					if (!active) return;
					if (revoked.has(item.connectionId)) throw new Error("permission_denied");
					await invokeLocalFiles("local_files_authorize", {
						context,
						config: {
							id: item.connectionId,
							connectorId: item.connectorId,
							scope: item.scope,
							capabilities: item.capabilities,
							revision: item.revision,
						},
					});
					written.set(item.connectionId, item);
				}
			} catch (error) {
				if (active) await failRequest(requestId, grantError(error), dispatchSeq);
				return;
			}
			await refreshReady(requestId, dispatchSeq);
		};

		const execute = async (command: ConnectorCommand) => {
			if (!active || realtime.status !== "open" || pending.has(command.id)) return;
			const appleCommand = command.connectorId?.startsWith("apple-") ?? false;
			const terminalCommand = command.operation === "shell" || command.operation === "shell_job";
			const desktopCommand = DESKTOP_OPERATIONS.has(command.operation);
			const browserCommand = isBrowserCommand(command.operation);
			const state: PendingCommand = {
				cancelled: false,
				apple: appleCommand,
				terminal: terminalCommand && !appleCommand,
				desktop: desktopCommand && !appleCommand,
				browser: browserCommand && !appleCommand,
				connectionId: command.connectionId,
				revision: command.revision,
			};
			pending.set(command.id, state);
			const work = { context, id: command.id, title: "", botName: "" };
			const finishWork = beginDeviceWork(work);
			try {
				let result: ConnectorCommandResult;
				const expiresAtMs = Date.parse(command.expiresAt);
				if (
					appleCommand
						? !eligibleApple(command)
						: !files || !eligible(command.connectionId) || command.deviceId !== context.deviceId
				)
					result = { ok: false, error: "permission_denied" };
				else if (terminalCommand && !eligibleTerminal(command)) result = { ok: false, error: "permission_denied" };
				else if (desktopCommand && !eligibleDesktop(command)) result = { ok: false, error: "permission_denied" };
				else if (browserCommand && !eligibleBrowser(command)) result = { ok: false, error: "permission_denied" };
				else if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) result = { ok: false, error: "cancelled" };
				else {
					const { origin, ...nativeCommand } = command;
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
						const native = { ...nativeCommand, expiresAtMs };
						const { operation, args } = command;
						if (!appleCommand && (operation === "asset_original" || operation === "file_preview")) {
							const file = await executeLocalFilePreview(context, native);
							if (
								!active ||
								state.cancelled ||
								realtime.status !== "open" ||
								!eligible(command.connectionId) ||
								expiresAtMs <= Date.now()
							)
								throw new Error("cancelled");
							if (file.kind === "file") {
								state.upload = new AbortController();
								const attachment = await api.uploadConnectorAttachment(command.id, file.blob, state.upload.signal);
								result = {
									ok: true,
									result:
										operation === "asset_original"
											? { kind: operation, attachment }
											: { kind: "file", sha256: file.sha256, attachment },
								};
							} else if (operation === "file_preview") result = { ok: true, result: file };
							else throw new Error("unsupported_file");
						} else if (!appleCommand && browserCommand) {
							result = await executeBrowser<ConnectorCommandResult>(context, { ...native, origin });
						} else if (!appleCommand && terminalCommand) {
							// `shell` and `shell_job` run in the native runner, which owns the process and
							// its job record; `shell_job` `wait` can take longer than a command's own
							// expiry, so a finished answer is still accepted after it.
							result = await executeShell<ConnectorCommandResult>(context, native);
						} else if (!appleCommand && desktopCommand) {
							// Desktop control answers its own `{ ok, error, permission? }` body, so a missing
							// macOS permission carries which one through to the server unchanged.
							result = await executeDesktop<ConnectorCommandResult>(context, native);
						} else if (!appleCommand) {
							result = await invokeLocalFiles<ConnectorCommandResult>("local_files_execute", {
								context,
								command: native,
							});
						} else if (
							operation === "apple_notes_attachment_read" ||
							operation === "apple_voice_memos_read" ||
							operation === "apple_voice_memos_transcribe"
						) {
							const { id, attachmentId } = args ?? {};
							if (!id || (operation === "apple_notes_attachment_read" && !attachmentId))
								throw new Error("path_invalid");
							const file = await executeAppleResourceFile(context, native);
							if (
								!active ||
								state.cancelled ||
								realtime.status !== "open" ||
								!eligibleApple(command) ||
								expiresAtMs <= Date.now()
							)
								throw new Error("cancelled");
							state.upload = new AbortController();
							if (operation === "apple_voice_memos_transcribe") {
								const { text } = await api.transcribeConnectorAudio(command.id, file, state.upload.signal);
								result = { ok: true, result: { kind: operation, id, text } };
							} else {
								const attachment = await api.uploadConnectorAttachment(command.id, file, state.upload.signal);
								result = {
									ok: true,
									result:
										operation === "apple_notes_attachment_read" && attachmentId
											? { kind: operation, id, attachmentId, attachment }
											: { kind: "apple_voice_memos_read", id, attachment },
								};
							}
						} else if (operation === "apple_photos_image") {
							// `view` asked for a photo's picture: encode at the read edge on the device,
							// stage it under this command, and hand the receipt back; the server marks it
							// ready and resolves the model's copy itself.
							const { id } = args ?? {};
							if (!id) throw new Error("path_invalid");
							const file = await executeAppleResourceFile(context, native);
							if (
								!active ||
								state.cancelled ||
								realtime.status !== "open" ||
								!eligibleApple(command) ||
								expiresAtMs <= Date.now()
							)
								throw new Error("cancelled");
							state.upload = new AbortController();
							const attachment = await api.uploadConnectorAttachment(command.id, file, state.upload.signal);
							result = { ok: true, result: { kind: "apple_photos_image", id, attachment } };
						} else {
							result = { ok: true, result: await executeAppleResource(context, native) };
						}
					} catch (error) {
						const code = error instanceof Error ? error.message : String(error);
						result = {
							ok: false,
							error: CONNECTOR_ERRORS.has(code) ? (code as "permission_denied") : "read_failed",
						};
					}
				}
				if (appleCommand && result.ok && (!eligibleApple(command) || expiresAtMs <= Date.now()))
					result = { ok: false, error: "cancelled" };
				if (appleCommand && !result.ok && result.error === "permission_denied") void refreshReady();
				if (active && !state.cancelled && realtime.status === "open") {
					if (!result.ok && result.error !== "cancelled") reportDeviceDiagnostic("connector_call_failed", result.error);
					if (work.title) work.title = activityLabel.current("tray.connector.report");
					state.tray?.update(work.title);
					await api.submitConnectorResult(command.id, result);
				}
			} catch {
				// The server owns the deadline and rejects receipts after cancellation or expiry.
			} finally {
				state.tray?.finish();
				pending.delete(command.id);
				finishWork();
			}
		};
		const cancel = (id: string, state: PendingCommand) => {
			if (state.cancelled) return;
			state.cancelled = true;
			state.upload?.abort();
			state.tray?.finish();
			if (state.apple) void cancelAppleResource(id).catch(() => {});
			else if (state.terminal) void cancelShell(id).catch(() => {});
			else if (state.browser) void cancelBrowser(id).catch(() => {});
			else if (files) void invokeLocalFiles("local_files_cancel", { commandId: id }).catch(() => {});
		};
		const stopEvents = realtime.subscribeEvents((event) => {
			if (event.type === "connector.command") void execute(event.command);
			else if (event.type === "connector.grant.request") void grant(event.requestId, event.grants, event.dispatchSeq);
			else if (event.type === "connector.command.cancelled") {
				const state = pending.get(event.commandId);
				if (state) cancel(event.commandId, state);
			}
		});
		const stopStatus = realtime.subscribe(() => {
			if (realtime.status !== "open") for (const [id, state] of pending) cancel(id, state);
			void refreshReady();
		});
		const stopGrants = onLocalFilesChanged((connectionId) => {
			if (connectionId) {
				revoked.add(connectionId);
				written.delete(connectionId);
				for (const [id, state] of pending) {
					if (state.connectionId === connectionId) cancel(id, state);
				}
			}
			void refreshReady();
		});
		const stopForeground = files || apple ? subscribeForeground(() => void refreshReady()) : undefined;
		const stopNativeFocus = apple ? subscribeNativeWindowFocus(() => void refreshReady()) : undefined;
		// A job that finished while the window was closed still has to reach the Bot: the native
		// watcher sends it once (recorded on disk), and this forwards it on the account socket.
		let stopShell: (() => void) | undefined;
		if (files)
			void listenShellJobFinished((event) => {
				if (active && realtime.status === "open") realtime.send(event);
			})
				.then((stop) => {
					if (active) stopShell = stop;
					else stop();
				})
				.catch(() => {});
		// A list that changed since the last one answered for: drop written grants it no longer names (a
		// cancel or a rollback), then report again so the server sees what this device now serves.
		syncListRef.current = (listed) => {
			// The server's list is authoritative once it arrives: a written grant it no longer names was
			// cancelled or rolled back, and one it names with another revision was replaced.
			const current = new Map(listed.map((connection) => [connection.id, connection.revision]));
			for (const [id, grant] of written) {
				if (current.get(id) !== grant.revision) written.delete(id);
			}
			for (const [id, state] of pending) {
				if ((written.get(state.connectionId)?.revision ?? current.get(state.connectionId)) !== state.revision)
					cancel(id, state);
			}
			void refreshReady();
		};
		void refreshReady();
		return () => {
			active = false;
			syncListRef.current = null;
			for (const [id, state] of pending) cancel(id, state);
			stopEvents();
			stopStatus();
			stopGrants();
			stopForeground?.();
			stopNativeFocus?.();
			stopShell?.();
			if (apple) void resetAppleConnectors(context).catch(() => {});
			realtime.send({ type: "connector.ready", connections: [] });
		};
	}, [api, context, realtime, query, files, apple]);
	return null;
}
