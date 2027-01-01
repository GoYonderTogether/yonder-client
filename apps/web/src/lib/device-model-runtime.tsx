import type {
	ClientEvent,
	DeviceModelEndpoint,
	DeviceModelProtocol,
	DeviceSyncEndpoint,
	ProviderProtocol,
	ServerEvent,
} from "@yonder/protocol";
import { useData, useProviders } from "@yonder/ui-data";
import { useEffect, useMemo } from "react";
import {
	chunkMessage,
	DEVICE_MODEL_CONCURRENCY,
	type DeviceLocalRequest,
	type DeviceRelayFailure,
	deviceLocalRequest,
	deviceModelDeadline,
	deviceRelayFailure,
	discoveryBody,
	endMessage,
	headMessage,
	MAX_DISCOVER_BYTES,
	MAX_PART_BYTES,
	modelTerminal,
	nativeRelayRequest,
	readyEndpoints,
	readyMessage,
} from "./device-local-wire.ts";
import { invokeDeviceModel, onDeviceModelEndpointsChanged } from "./device-model-native.ts";
import { deviceModelStream } from "./device-model-stream.ts";
import { beginDeviceWork } from "./device-work.ts";
import { useLocalFilesContext } from "./local-files.ts";
import { listenLocalModelConfig, localModelNative, onLocalModelConfigChanged } from "./local-model-config.ts";

/** Native commands run one at a time so activate/reset cannot race a newer session. */
let nativeLifecycle = Promise.resolve();
function nativeLifetime(name: "activate" | "reset", context: NonNullable<ReturnType<typeof useLocalFilesContext>>) {
	const next = nativeLifecycle.then(() => invokeDeviceModel<void>(name, { context }));
	nativeLifecycle = next.catch(() => {});
	return next;
}

/** Settings wait for the application's session without activating a stale session themselves. */
export function waitForDeviceModelScope() {
	return nativeLifecycle;
}

const byteLength = (value: string) => new TextEncoder().encode(value).length;

/**
 * The device side of a device-local provider call. The server sends one `provider.relay.request`
 * with `mode: "device-local"` to a session of the bound device; this runtime runs it here — the
 * only machine the endpoint is reachable from — and answers with a head, ordered parts and an end.
 *
 * The request names an approved endpoint, never a URL or a key, so nothing the server sends can
 * point this device at an address the owner did not approve. Only the main window of a desktop
 * device runs this.
 */
/** A device endpoint speaks the provider's own wire; only the two pre-release names are mapped. */
export function deviceWire(protocol: ProviderProtocol | "openai" | "anthropic"): DeviceModelProtocol {
	if (protocol === "openai") return "openai-chat";
	if (protocol === "anthropic") return "anthropic-messages";
	return protocol;
}

export function DeviceModelRuntime() {
	const context = useLocalFilesContext();
	const { api, realtime } = useData();
	const providers = useProviders({ enabled: context !== null });
	const bindings = useMemo(
		() =>
			JSON.stringify(
				(providers.data?.items ?? [])
					.filter((provider) => (provider.target?.deviceId ?? provider.deviceId) === context?.deviceId)
					.map(
						(provider) =>
							[provider.target?.endpointId ?? provider.endpointId ?? "", deviceWire(provider.protocol)] as const,
					)
					.filter(([endpointId]) => endpointId)
					.sort(),
			),
		[providers.data, context?.deviceId],
	);

	useEffect(() => {
		if (!context) return;
		void nativeLifetime("activate", context).catch(() => {});
		return () => {
			void nativeLifetime("reset", context).catch(() => {});
		};
	}, [context]);

	// One replace-all sync for the file and approved subscriptions. A failed read of either
	// source must never look like the owner removed all of its endpoints.
	const refetchProviders = providers.refetch;
	useEffect(() => {
		if (!context || !api) return;
		let active = true;
		let disposeListener: (() => void) | undefined;
		let lastSynced = "";
		let version = 0;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let watching = false;
		let writes = Promise.resolve();
		const sync = () => {
			clearTimeout(retry);
			const current = ++version;
			writes = writes
				.then(async () => {
					if (!active || current !== version) return;
					if (!watching) {
						await waitForDeviceModelScope();
						if (!active) return;
						await localModelNative().watch(context);
						watching = true;
					}
					const [file, subscriptions] = await Promise.all([
						localModelNative().status(),
						invokeDeviceModel<DeviceSyncEndpoint[]>("subscriptions", { context }),
					]);
					if (
						!active ||
						current !== version ||
						!Array.isArray(file?.endpoints) ||
						file.lastError ||
						!file.lastSyncedAt ||
						file.reloading ||
						!Array.isArray(subscriptions)
					)
						return;
					const endpoints = [...file.endpoints, ...subscriptions];
					const wire = JSON.stringify(endpoints);
					if (wire === lastSynced) return;
					await api.syncDeviceProviders({ deviceId: context.deviceId, endpoints });
					lastSynced = wire;
					if (active) void refetchProviders();
				})
				.catch(() => {
					if (active && current === version) retry = setTimeout(sync, 15_000);
				});
		};
		void listenLocalModelConfig()
			.then((dispose) => {
				if (active) disposeListener = dispose;
				else dispose();
			})
			.catch(() => undefined);
		const unsubscribe = onLocalModelConfigChanged(sync);
		const unsubscribeEndpoints = onDeviceModelEndpointsChanged(sync);
		sync();
		return () => {
			active = false;
			clearTimeout(retry);
			unsubscribe();
			unsubscribeEndpoints();
			disposeListener?.();
		};
	}, [context, api, refetchProviders]);

	useEffect(() => {
		if (!context) return;
		const protocols = new Map<string, DeviceModelProtocol>(JSON.parse(bindings));
		let active = true;
		let readiness = 0;
		let announced = "";
		let known: DeviceModelEndpoint[] = [];
		/** Calls running here, by relay id, with the way to stop one. */
		const running = new Map<string, () => void>();
		const send = (message: ClientEvent) => {
			try {
				return realtime.send(message);
			} catch {
				return false;
			}
		};

		/** Announce the endpoints a provider of this account points at, and only those. */
		const refresh = async () => {
			const version = ++readiness;
			if (!active || realtime.status !== "open") return;
			await waitForDeviceModelScope();
			if (!active || version !== readiness) return;
			const entries = await invokeDeviceModel<DeviceModelEndpoint[]>("ready", {
				context,
				includeSubscriptions: true,
			}).catch(() => []);
			if (!active || version !== readiness) return;
			known = readyEndpoints(entries).filter(({ endpointId }) => protocols.has(endpointId));
			const wire = JSON.stringify(known);
			if (wire !== announced && send(readyMessage(known))) announced = wire;
		};

		async function model(request: DeviceLocalRequest) {
			const { relayId, endpointId, expiresAt, operation, protocol } = request;
			if (!context || !active || running.has(relayId) || realtime.status !== "open") return;
			const deadline = deviceModelDeadline(Date.parse(expiresAt));
			const endpoint = known.find(
				(item) => item.endpointId === endpointId && item.revision === request.revision && item.protocol === protocol,
			);
			if (
				deadline === null ||
				protocols.get(endpointId) !== protocol ||
				(request.streamIdle && !endpoint?.streamIdle)
			) {
				send(endMessage(relayId, 0, deadline === null ? "timeout" : "endpoint_unavailable"));
				return;
			}
			if (running.size >= DEVICE_MODEL_CONCURRENCY) {
				send(endMessage(relayId, 0, "rate_limited"));
				return;
			}
			const finishWork = beginDeviceWork({ context, id: relayId, title: endpoint?.label });
			let ended = false;
			let sentHead = false;
			let finishNative: (() => void) | undefined;
			const stream = deviceModelStream(
				async (seq, part) => {
					// WebSocket has no drain event. Pause only this writer while the shared socket is busy.
					let queued = realtime.bufferedAmount;
					let progress = performance.now();
					while (!ended && realtime.status === "open" && queued >= 4 * MAX_PART_BYTES) {
						await new Promise((resolve) => setTimeout(resolve, 32));
						if (realtime.bufferedAmount < queued) progress = performance.now();
						if (performance.now() - progress >= 30_000) throw new Error("connection_interrupted");
						queued = realtime.bufferedAmount;
					}
					if (ended || realtime.status !== "open" || !send(chunkMessage(relayId, seq, part)))
						throw new Error("connection_interrupted");
				},
				(error) => finish(error, true),
				request.streamIdle,
			);
			const stop = (cancel: boolean) => {
				ended = true;
				stream.stop();
				finishNative?.();
				finishWork();
				running.delete(relayId);
				if (cancel) void invokeDeviceModel("cancel", { context, requestId: relayId }).catch(() => {});
			};
			const finish = (error?: DeviceRelayFailure, cancel = false) => {
				if (ended) return;
				stop(cancel);
				send(endMessage(relayId, stream.count(), error));
			};
			const head = (contentType: "application/json" | "text/event-stream") => {
				if (sentHead) return;
				sentHead = send(headMessage(relayId, contentType));
				if (!sentHead) finish("connection_interrupted", true);
			};
			running.set(relayId, () => stop(true));
			try {
				const { Channel } = await import("@tauri-apps/api/core");
				if (!active || ended) return;
				const nativeDone = new Promise<void>((resolve) => {
					finishNative = resolve;
				});
				const channel = new Channel<{ type: "data"; data: string } | { type: "done" }>((frame) => {
					if (!active || ended) return;
					if (frame.type === "data") {
						head("text/event-stream");
						stream.push(frame.data);
					}
					if (frame.type === "done") finishNative?.();
				});
				const response = await invokeDeviceModel<{ models?: string[] }>("execute", {
					context,
					request: nativeRelayRequest(request, deadline),
					channel,
				});
				if (!active || ended) return;
				if (operation === "discover") {
					const body = discoveryBody(response.models ?? []);
					if (byteLength(body) > MAX_DISCOVER_BYTES) return finish("total_bytes");
					head("application/json");
					return (await stream.finish(body)) === null ? finish("invalid_response") : finish();
				}
				await nativeDone;
				if (!active || ended) return;
				head("text/event-stream");
				if ((await stream.finish(modelTerminal(protocol))) === null) return finish("invalid_response");
				finish();
			} catch (error) {
				if (ended) return;
				const failure = deviceRelayFailure(error);
				// Drain only verified frames on transport loss. No synthetic completion on a partial stream.
				if (failure === "connection_interrupted" || failure === "timeout" || failure === "idle") await stream.finish();
				finish(failure);
			}
		}

		const disposeEvents = realtime.subscribeEvents((event: ServerEvent) => {
			const request = deviceLocalRequest(event);
			if (request) void model(request);
			else {
				const cancel = event as { type?: string; relayId?: unknown; mode?: unknown } | null;
				if (cancel?.type === "provider.relay.cancel" && cancel.mode === "device-local")
					if (typeof cancel.relayId === "string") running.get(cancel.relayId)?.();
			}
		});
		const disposeStatus = realtime.subscribe(() => {
			if (realtime.status === "open") void refresh();
			else {
				for (const stop of running.values()) stop();
				running.clear();
				announced = "";
				known = [];
				readiness++;
			}
		});
		const disposeLocal = onDeviceModelEndpointsChanged(() => void refresh());
		void refresh();
		return () => {
			active = false;
			for (const stop of running.values()) stop();
			running.clear();
			disposeEvents();
			disposeStatus();
			disposeLocal();
		};
	}, [context, realtime, bindings]);
	return null;
}
