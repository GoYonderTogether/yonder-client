import { isSettingId, SETTINGS_CATALOG } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import type { SidePanelControls } from "@yonder/ui-shell";
import { createContext, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useAppNotice } from "../features/shared/notice.tsx";
import type { ChatSourceRequest } from "../pages/chat-source-context.tsx";
import { panelPath } from "./settings-navigation.ts";

const RECORDING_LINK_PREFIX = "https://yonderbot.net/open/recording/";
const RECORDING_LINK =
	/^https:\/\/yonderbot\.net\/open\/recording\/(mtg_[0-7][0-9A-HJKMNP-TV-Z]{25})\/(0|[1-9][0-9]*)(?:\?v=([0-9a-f]{8}))?$/;

/** Deterministic 8-hex FNV-1a fingerprint matching backend meeting-tools to detect final-transcript drift. */
export function recordingSentenceHash(text: string): string {
	const normalized = text.trim().replace(/\s+/gu, " ");
	let h = 0x811c9dc5;
	for (let i = 0; i < normalized.length; i++) {
		h ^= normalized.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, "0");
}

// Link IDs are public, not arbitrary router paths. Navigation never changes a setting.
export function productTarget(value: string, botId?: string) {
	if (value.startsWith(RECORDING_LINK_PREFIX)) {
		const recording = RECORDING_LINK.exec(value);
		const recordingId = recording?.[1];
		const startMsRaw = recording?.[2];
		const version = recording?.[3];
		if (!recordingId || !startMsRaw) return null;
		const startMs = Number(startMsRaw);
		if (!Number.isSafeInteger(startMs) || startMs < 0 || String(startMs) !== startMsRaw) return null;
		return { recordingId, startMs, version };
	}
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}
	if (
		url.origin !== "https://yonderbot.net" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		!url.pathname.startsWith("/open/")
	)
		return null;
	const id = url.pathname.slice(6);
	if (id === "memory" || id === "timeline" || id === "tasks" || id === "settings")
		return { path: { memory: "/memory", timeline: "/memory/timeline", tasks: "/tasks", settings: "/me" }[id] };
	if (isSettingId(id)) {
		const entry = SETTINGS_CATALOG[id];
		if (entry.mode !== "panel" || (entry.path.includes(":bot") && !botId)) return null;
		return {
			path: panelPath(id, entry.path, botId),
			connectorId: "connectorId" in entry ? entry.connectorId : undefined,
		};
	}
	const match = /^chat\/([A-Za-z0-9_-]{1,96})(?:\/([A-Za-z0-9_-]{1,96}))?$/.exec(id);
	return match ? { conversation: match[1], message: match[2] } : null;
}

export type ProductTarget = NonNullable<ReturnType<typeof productTarget>>;
export type WatchOrigin = { kind: "goal" | "schedule"; id: string };
export const ProductLinkContext = createContext<{
	resolve: (href: string) => ProductTarget | null;
	restoreWatch?: WatchOrigin | undefined;
	open: (target: ProductTarget, memoryEntry?: string, origin?: WatchOrigin) => void;
} | null>(null);

export function useProductLinks(
	tabLocation: string,
	botId: string | undefined,
	resolve: (id: string) => string | undefined,
	side: SidePanelControls | null,
	onOpenChatSource?: (request: ChatSourceRequest) => void,
) {
	const navigate = useNavigate();
	const location = useLocation();
	const { realtime } = useData();
	const show = useAppNotice();
	const { t } = useTranslation();
	const mounted = useRef(true);
	const latestOpen = useRef(0);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	useEffect(
		() =>
			realtime.subscribeEvents((event) => {
				if (event.type !== "device.page.suggested") return;
				const id = event.page;
				if (id !== "devices" && id !== "timeline" && id !== "tasks" && id !== "memory" && id !== "settings") return;
				const path = productTarget(`https://yonderbot.net/open/${id}`)?.path;
				if (path)
					show({
						key: `open-${id}`,
						text: t("me.pageSuggestion.prompt"),
						action: { label: t(`me.pageSuggestion.${id}`), run: () => navigate(path, { state: { tabLocation } }) },
					});
			}),
		[realtime, show, t, navigate, tabLocation],
	);
	return {
		restoreWatch: location.pathname === "/tasks" ? (location.state?.sourceWatch as WatchOrigin | undefined) : undefined,
		resolve: (href: string) => productTarget(href, botId),
		open: (target: ProductTarget, memoryEntry?: string, origin?: WatchOrigin) => {
			const requestId = ++latestOpen.current;
			if (target.recordingId !== undefined && target.startMs !== undefined) {
				if (!side) {
					show({ key: "missing-reference", tone: "warning", text: t("chat.quoteUnavailable") });
					return;
				}
				const recordingId = target.recordingId;
				const startMs = target.startMs;
				const version = target.version;
				void import("../pages/meeting-detail.tsx")
					.then(({ openMeetingDetail }) => {
						if (!mounted.current || latestOpen.current !== requestId) return;
						if (
							!openMeetingDetail(side, recordingId, t("meetingRecorder.defaultTitle"), {
								mode: "original",
								startMs,
								...(version ? { version } : {}),
							})
						)
							show({ key: "missing-reference", tone: "warning", text: t("chat.quoteUnavailable") });
					})
					.catch(() => {
						if (!mounted.current || latestOpen.current !== requestId) return;
						show({ key: "missing-reference", tone: "warning", text: t("chat.quoteUnavailable") });
					});
				return;
			}
			const path = target.path ?? (target.conversation && resolve(target.conversation));
			if (!path) {
				show({ key: "missing-reference", tone: "warning", text: t("chat.quoteUnavailable") });
				return;
			}
			// Preserve the selected experience on the history entry that native Back will revisit.
			const fromTimeline = Boolean(
				target.conversation &&
					(memoryEntry ||
						origin ||
						location.pathname.startsWith("/memory/") ||
						location.pathname.startsWith("/tasks/")),
			);
			const navigateToChat = () => {
				if (target.message && path === location.pathname && !location.search && !fromTimeline) {
					const source = document.activeElement?.closest<HTMLElement>(".message-product-reference");
					window.dispatchEvent(
						new CustomEvent("yonder:message-jump", {
							detail: {
								conversationId: target.conversation,
								messageId: target.message,
								keyboard: source?.matches(":focus-visible"),
								source,
							},
						}),
					);
					return;
				}
				if (fromTimeline && (memoryEntry || origin))
					navigate(location, { replace: true, state: { ...location.state, memoryEntry, sourceWatch: origin } });
				navigate(path, {
					state: {
						tabLocation,
						connectorId: target.connectorId,
						statusMessageId: target.message,
						...(fromTimeline ? { fromTimeline: true } : {}),
					},
				});
			};
			if (target.conversation && fromTimeline && onOpenChatSource) {
				onOpenChatSource({
					conversationId: target.conversation,
					messageId: target.message,
					openFullChat: navigateToChat,
				});
				return;
			}
			navigateToChat();
		},
	};
}
