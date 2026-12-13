import type {
	ClientEvent,
	DeviceModelEndpoint,
	DeviceModelProtocol,
	DeviceSyncEndpoint,
	ProviderProtocol,
	ServerEvent,
} from "@yonder/protocol";
import { useData, useProviders } from "@yonder/ui-data";
import { useEffect, useMemo, useRef } from "react";
import {
	chunkMessage,
	type DeviceLocalRequest,
	deviceLocalRequest,
	deviceModelError,
	discoveryBody,
	endMessage,
	headMessage,
	MAX_DISCOVER_BYTES,
	MAX_LIFETIME_MS,
	nativeRelayRequest,
	OPENAI_TERMINAL,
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

/** The OpenAI-shaped stream ends with `[DONE]`; an Anthropic one ends with a part the server sees itself. */
function openAiTerminal(protocol: DeviceModelProtocol, body: unknown): string | undefined {
	// Only the Anthropic wire ends on its own event; the OpenAI shapes and Gemini end on `[DONE]`.
	if (protocol === "anthropic-messages") return undefined;
	return (body as { stream?: unknown } | null)?.stream === true ? OPENAI_TERMINAL : undefined;
}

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
	/**
	 * Endpoint id to wire protocol: the only endpoints this account has pointed at this device. The
	 * string form is what the effect below compares, so a re-render with the same bindings is free.
	 */
	const bound = useMemo(
		() =>
			(providers.data?.items ?? [])
				.filter((provider) => (provider.target?.deviceId ?? provider.deviceId) === context?.deviceId)
				.map(
					(provider) =>
						[provider.target?.endpointId ?? provider.endpointId ?? "", deviceWire(provider.protocol)] as const,
				)
				.filter(([endpointId]) => endpointId)
				.sort(),
		[providers.data, context?.deviceId],
	);
	const boundKey = bound.map(([endpointId, protocol]) => `${endpointId}:${protocol}`).join("\n");
	const protocols = useRef(new Map<string, DeviceModelProtocol>());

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

	// `bound` is compared through `boundKey`; its array identity changes on every render.
	// biome-ignore lint/correctness/useExhaustiveDependencies: see above
	useEffect(() => {
		if (!context) return;
		protocols.current = new Map(bound);
		let active = true;
		let readiness = 0;
		let announced = "";
		let known: DeviceModelEndpoint[] = [];
		/** Calls running here, by relay id, with the way to stop one. */
		const running = new Map<string, () => void>();
		const send = (message: ClientEvent) => realtime.send(message as Parameters<typeof realtime.send>[0]);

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
			known = entries;
			const endpoints = readyEndpoints(known).filter(({ endpointId }) => protocols.current.has(endpointId));
			const wire = JSON.stringify(endpoints);
			if (wire === announced) return;
			announced = wire;
			send(readyMessage(endpoints));
		};

		async function model(request: DeviceLocalRequest) {
			const { relayId, endpointId, expiresAt, operation, protocol } = request;
			if (!context || !active || running.has(relayId) || realtime.status !== "open" || running.size >= 4) return;
			const remaining = Date.parse(expiresAt) - Date.now();
			if (remaining <= 0 || remaining > MAX_LIFETIME_MS || protocols.current.get(endpointId) !== protocol) {
				send(endMessage(relayId, 0, remaining <= 0 ? "timeout" : "endpoint_unavailable"));
				return;
			}
			const title = known.find((item) => item.endpointId === endpointId)?.label;
			const finishWork = beginDeviceWork({ context, id: relayId, title });
			let ended = false;
			let finishNative: (() => void) | undefined;
			let releaseHead!: () => void;
			/** The server drops a chunk that arrives before the head, so parts wait for it. */
			const headed = new Promise<void>((resolve) => {
				releaseHead = resolve;
			});
			const stream = deviceModelStream(
				async (seq, part) => {
					await headed;
					if (!active || ended) return;
					if (byteLength(part) > 65_536) throw new Error("invalid_response");
					send(chunkMessage(relayId, seq, part));
				},
				() => finish("invalid_response"),
			);
			const finish = (error?: ReturnType<typeof deviceModelError>) => {
				if (ended) return;
				ended = true;
				send(endMessage(relayId, stream.count(), error));
				running.delete(relayId);
				stream.stop();
			};
			let sentHead = false;
			const head = (contentType: "application/json" | "text/event-stream") => {
				if (sentHead) return;
				sentHead = true;
				send(headMessage(relayId, contentType));
				releaseHead();
			};
			running.set(relayId, () => {
				finishWork();
				ended = true;
				finishNative?.();
				releaseHead();
				stream.stop();
				running.delete(relayId);
				// The server already forgot this call; stopping the work here is all that is left.
				void invokeDeviceModel("cancel", { context, requestId: relayId }).catch(() => {});
			});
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
					request: nativeRelayRequest(request),
					channel,
				});
				if (!active || ended) return;
				if (operation === "discover") {
					const body = discoveryBody(response.models ?? []);
					if (byteLength(body) > MAX_DISCOVER_BYTES) return finish("invalid_response");
					head("application/json");
					return (await stream.finish(body)) === null ? finish("invalid_response") : finish();
				}
				await nativeDone;
				if (!active || ended) return;
				head("text/event-stream");
				if ((await stream.finish(openAiTerminal(protocol, request.body))) === null) return finish("invalid_response");
				finish();
			} catch (error) {
				if (active && !ended) finish(deviceModelError(error));
			} finally {
				finishWork();
				releaseHead();
				running.delete(relayId);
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
	}, [context, realtime, boundKey]);
	return null;
}
