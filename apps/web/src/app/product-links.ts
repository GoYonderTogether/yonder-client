import { isSettingId, SETTINGS_CATALOG } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { createContext, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useAppNotice } from "../features/shared/notice.tsx";

// Link IDs are public, not arbitrary router paths. Navigation never changes a setting.
export function productTarget(value: string, botId?: string) {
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
			path: `/me/${entry.path.replace(":bot", () => encodeURIComponent(botId ?? ""))}`,
			connectorId: "connectorId" in entry ? entry.connectorId : undefined,
		};
	}
	const match = /^chat\/([A-Za-z0-9_-]{1,96})(?:\/([A-Za-z0-9_-]{1,96}))?$/.exec(id);
	return match ? { conversation: match[1], message: match[2] } : null;
}

export type ProductTarget = NonNullable<ReturnType<typeof productTarget>>;
export const ProductLinkContext = createContext<{
	resolve: (href: string) => ProductTarget | null;
	open: (target: ProductTarget) => void;
} | null>(null);

export function useProductLinks(
	tabLocation: string,
	botId: string | undefined,
	resolve: (id: string) => string | undefined,
) {
	const navigate = useNavigate();
	const { realtime } = useData();
	const show = useAppNotice();
	const { t } = useTranslation();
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
		resolve: (href: string) => productTarget(href, botId),
		open: (target: ProductTarget) => {
			const path = target.path ?? (target.conversation && resolve(target.conversation));
			if (path)
				navigate(path, { state: { tabLocation, connectorId: target.connectorId, statusMessageId: target.message } });
			else show({ key: "missing-reference", tone: "warning", text: t("chat.quoteUnavailable") });
		},
	};
}
