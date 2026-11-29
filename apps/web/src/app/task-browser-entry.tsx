import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { webPreviewUrl } from "../lib/document-navigation.ts";
import { supportsDesktopBrowser } from "../lib/platform.ts";
import {
	OPEN_TASK_BROWSER,
	observeTaskBrowserState,
	readTaskBrowserState,
	type TaskBrowserSession,
} from "../lib/task-browser.ts";
import { TaskBrowserView } from "./task-browser-view.tsx";
import type { DetailTabs } from "./use-detail-tabs.ts";

function interactionKey(session: TaskBrowserSession) {
	if (session.pendingOrigin) return `origin:${session.pendingOrigin}`;
	if (session.handoff?.status === "requested") return `help:${session.handoff.requestId}`;
}

export function TaskBrowserEntry({
	conversationId,
	open,
}: {
	conversationId: string | undefined;
	open: DetailTabs["open"];
}) {
	const { t } = useTranslation();
	const shown = useRef(new Map<string, string>());
	const [sessions, setSessions] = useState<readonly TaskBrowserSession[]>([]);
	const show = useEffectEvent((session: TaskBrowserSession) => {
		const interaction = interactionKey(session);
		if (interaction) shown.current.set(session.id, interaction);
		const title = session.title || webPreviewUrl(session.url ?? "")?.host || t("nav.taskBrowser");
		open({
			kind: "page",
			page: {
				key: `task-browser:${session.id}`,
				title,
				icon: <Globe size={ICON_SIZE.sm} aria-hidden="true" />,
				content: <TaskBrowserView initial={session} />,
			},
		});
	});

	useEffect(() => {
		if (!supportsDesktopBrowser()) return;
		const stop = observeTaskBrowserState((state) => setSessions(state.sessions));
		let disposed = false;
		const onOpen = (event: Event) => {
			const id: unknown = (event as CustomEvent).detail;
			void readTaskBrowserState()
				.then(({ sessions }) => {
					const session = sessions.find((item) => item.id === id);
					if (!disposed && session) show(session);
				})
				.catch(() => undefined);
		};
		window.addEventListener(OPEN_TASK_BROWSER, onOpen);
		return () => {
			disposed = true;
			stop();
			window.removeEventListener(OPEN_TASK_BROWSER, onOpen);
		};
	}, []);

	useEffect(() => {
		for (const [id, interaction] of shown.current) {
			if (!sessions.some((session) => session.id === id && interactionKey(session) === interaction))
				shown.current.delete(id);
		}
		const pending = sessions.find((session) => {
			const interaction = interactionKey(session);
			return interaction && session.conversationId === conversationId && shown.current.get(session.id) !== interaction;
		});
		if (pending) show(pending);
	}, [conversationId, sessions]);
	return null;
}
