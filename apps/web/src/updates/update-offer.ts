import { ApiError } from "@yonder/api-client";
import { type ReleaseChannel, useData } from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState } from "react";
import { BUILD_VERSION, internalBuild, NATIVE_BUILD_CHANNEL } from "../lib/config.ts";
import { browserBeta } from "./channel-path.ts";
import { compareVersions } from "./version.ts";

const PATH = "/v1/devices/update";
const PLATFORMS = ["web", "macos", "windows", "android", "ios"] as const;
export type UpdateOfferPlatform = (typeof PLATFORMS)[number];
type Channel = ReleaseChannel | "testflight-internal" | "testflight-public";
export type UpdateOffer = {
	id: string;
	version: string;
	build?: string;
	platform: UpdateOfferPlatform;
	channel: Channel;
	url?: string;
	manifest?: Record<string, unknown>;
};

const publicInvitation = "https://testflight.apple.com/join/8C5Y9KHQ";

function publicBuild(version: string) {
	const suffix = /^0\.\d+\.(\d{8})$/.exec(version)?.[1];
	return suffix ? `${suffix}.1` : undefined;
}

export function updateOfferChannel(platform: UpdateOfferPlatform, choice: ReleaseChannel = "stable"): Channel | null {
	if (internalBuild()) return null;
	if (platform !== "ios") return choice;
	if (import.meta.env.VITE_YONDER_UPDATE_CHANNEL === "testflight-public") {
		const build = publicBuild(BUILD_VERSION);
		return build && build === import.meta.env.VITE_YONDER_TESTFLIGHT_BUILD ? "testflight-public" : null;
	}
	return choice === "beta" ? "testflight-internal" : null;
}

export function installedReleaseChannel(platform: string): ReleaseChannel {
	if (platform === "web") return browserBeta(window.location.pathname) ? "beta" : "stable";
	return NATIVE_BUILD_CHANNEL;
}

export function trustedTestFlightUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !/^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{8}$/.test(value)) return;
	return value;
}

export function trustedAppStoreUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !/^https:\/\/apps\.apple\.com\/[a-z]{2}\/app\/id6829804055$/.test(value)) return;
	return value;
}

export function readUpdateOffer(
	value: unknown,
	platform: string,
	channel: Channel,
	current = BUILD_VERSION,
	installedChannel: ReleaseChannel = "stable",
): UpdateOffer | null {
	if (!PLATFORMS.some((item) => item === platform)) return null;
	const raw = (value as { release?: unknown } | null)?.release;
	if (!raw || typeof raw !== "object") return null;
	const data = raw as Partial<UpdateOffer>;
	if (
		typeof data.id !== "string" ||
		!/^[A-Za-z0-9:._-]{1,128}$/.test(data.id) ||
		data.platform !== platform ||
		!(data.channel === channel || (channel === "beta" && data.channel === "stable")) ||
		typeof data.version !== "string" ||
		data.version.length > 48
	)
		return null;
	if (
		platform === "ios" &&
		channel === "stable" &&
		!/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(data.version)
	)
		return null;
	if (channel === "testflight-public") {
		const installed = publicBuild(current);
		if (
			platform !== "ios" ||
			data.url !== publicInvitation ||
			!installed ||
			!data.build ||
			data.build !== publicBuild(data.version) ||
			data.build <= installed
		)
			return null;
	}
	try {
		const order = compareVersions(data.version, current);
		const returning =
			installedChannel === "beta" &&
			channel === "stable" &&
			(platform === "web" || platform === "macos" || platform === "windows");
		if (order === 0 || (order < 0 && !returning)) return null;
	} catch {
		return null;
	}
	const url =
		platform === "ios"
			? channel === "stable"
				? trustedAppStoreUrl(data.url)
				: trustedTestFlightUrl(data.url)
			: undefined;
	if (platform === "ios" && !url) return null;
	const manifest =
		data.manifest && typeof data.manifest === "object" && !Array.isArray(data.manifest) ? data.manifest : undefined;
	return {
		id: data.id,
		version: data.version,
		platform: data.platform,
		channel: data.channel,
		...(url ? { url } : {}),
		...(channel === "testflight-public" && data.build ? { build: data.build } : {}),
		...(manifest ? { manifest } : {}),
	};
}

/** A socket event is a hint, never an installer URL; the authenticated endpoint is authoritative. */
export function useUpdateOffer(owner: string | undefined, platform: string, choice: ReleaseChannel) {
	const { client, realtime, storage } = useData();
	const channel = PLATFORMS.some((item) => item === platform)
		? updateOfferChannel(platform as UpdateOfferPlatform, choice)
		: null;
	const installedChannel = installedReleaseChannel(platform);
	const scope = owner && channel ? `${owner}:${platform}:${BUILD_VERSION}:${channel}` : null;
	const readSelection = useCallback(
		async (signal?: AbortSignal, allowAppStore = false) => {
			const selected = allowAppStore && platform === "ios" && choice === "stable" ? "stable" : channel;
			if (internalBuild() || !owner || !selected) return { offer: null };
			const path =
				selected === "testflight-public"
					? `${PATH}?channel=${selected}&build=${import.meta.env.VITE_YONDER_TESTFLIGHT_BUILD}`
					: `${PATH}?channel=${selected}&productLinks=1${installedChannel === "beta" ? "&installedChannel=beta" : ""}`;
			try {
				const reply = await client.request<unknown>(path, { ...(signal ? { signal } : {}) });
				const data = reply as { release?: unknown; upToDate?: unknown } | null;
				return {
					offer: readUpdateOffer(reply, platform, selected, BUILD_VERSION, installedChannel),
					upToDate: data?.release === null && data.upToDate === true,
				};
			} catch (error) {
				if (error instanceof ApiError && error.status === 404) return { offer: null };
				throw error;
			}
		},
		[client, owner, channel, choice, installedChannel, platform],
	);
	const readOffer = useCallback(
		async (signal?: AbortSignal, allowAppStore = false) => (await readSelection(signal, allowAppStore)).offer,
		[readSelection],
	);
	const dismissal = scope ? `update-notice.dismissed.${scope}` : null;
	const [result, setResult] = useState<{
		scope: string;
		offer: UpdateOffer | null;
		upToDate?: boolean;
		failed?: true;
	}>();
	const [dismissed, setDismissed] = useState<{ scope: string; id: string }>();
	const acknowledged = useRef(new Set<string>());
	useEffect(() => {
		if (!scope || !channel) return;
		const controller = new AbortController();
		let running = false;
		let pending = false;
		let sawOpen = realtime.status === "open";
		const check = async () => {
			if (controller.signal.aborted) return;
			if (running) {
				pending = true;
				return;
			}
			running = true;
			try {
				const next = await readSelection(controller.signal);
				if (!controller.signal.aborted) setResult({ scope, ...next });
			} catch {
				if (!controller.signal.aborted) setResult({ scope, offer: null, failed: true });
			} finally {
				running = false;
				if (pending) {
					pending = false;
					void check();
				}
			}
		};
		const unStatus = realtime.subscribe(() => {
			if (realtime.status !== "open") return;
			if (sawOpen) void check();
			sawOpen = true;
		});
		const unEvent = realtime.subscribeEvents((event) => {
			if (
				event.type === "device.update.available" ||
				(event.type === "message.created" && event.message.senderKind === "bot" && event.message.releaseUpdate?.id)
			)
				void check();
		});
		const foreground = () => {
			if (
				document.visibilityState === "visible" &&
				(platform === "android" || channel !== "stable" || installedChannel === "beta")
			)
				void check();
		};
		// Android's installer-ready OS notification opens/resumes the same app, not a chat route.
		document.addEventListener("visibilitychange", foreground);
		void check();
		return () => {
			controller.abort();
			unStatus();
			unEvent();
			document.removeEventListener("visibilitychange", foreground);
		};
	}, [realtime, scope, channel, installedChannel, platform, readSelection]);

	const refresh = useCallback(async () => {
		const next = await readSelection();
		if (scope) setResult({ scope, ...next });
		return next.offer;
	}, [readSelection, scope]);

	const selection = result?.scope === scope ? result : undefined;
	const offer = selection?.offer ?? null;
	const dismissalId =
		(dismissed?.scope === dismissal ? dismissed?.id : undefined) ?? (dismissal ? storage.get(dismissal) : null);
	const visible = offer?.id === dismissalId ? null : offer;
	const acknowledge = useCallback(
		(offer: UpdateOffer) => {
			if (!scope || offer.platform !== "android" || offer.channel !== "stable") return;
			const key = `${scope}:${offer.id}`;
			if (acknowledged.current.has(key)) return;
			acknowledged.current.add(key);
			void client
				.request(PATH, { method: "POST", body: { channel: offer.channel, releaseId: offer.id } })
				.catch(() => acknowledged.current.delete(key));
		},
		[client, scope],
	);
	const dismiss = useCallback(
		(id: string) => {
			if (!dismissal) return;
			setDismissed({ scope: dismissal, id });
			storage.set(dismissal, id);
		},
		[dismissal, storage],
	);
	return { offer: visible, enabled: !!scope, selection, dismiss, acknowledge, readOffer, refresh };
}
