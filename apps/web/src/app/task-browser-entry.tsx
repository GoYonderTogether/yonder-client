import { IconButton, Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { webPreviewUrl } from "../lib/document-navigation.ts";
import { supportsDesktopBrowser } from "../lib/platform.ts";
import { observeTaskBrowserState, type TaskBrowserSession } from "../lib/task-browser.ts";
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
	const label = t("nav.taskBrowser");
	const title = (session: TaskBrowserSession) =>
		session.title?.trim() || webPreviewUrl(session.url ?? "")?.host || label;
	const show = (session: TaskBrowserSession) => {
		const interaction = interactionKey(session);
		if (interaction) shown.current.set(session.id, interaction);
		open({
			kind: "page",
			page: {
				key: `task-browser:${session.id}`,
				title: title(session),
				icon: <Globe size={ICON_SIZE.sm} aria-hidden="true" />,
				content: <TaskBrowserView initial={session} />,
			},
		});
	};
	const showPending = useEffectEvent(show);

	useEffect(() => {
		if (supportsDesktopBrowser()) return observeTaskBrowserState((state) => setSessions(state.sessions));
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
		if (pending) showPending(pending);
	}, [conversationId, sessions]);

	const first = sessions[0];
	if (!first) return null;
	const icon = <Globe size={ICON_SIZE.md} aria-hidden="true" />;
	if (sessions.length === 1)
		return (
			<IconButton aria-label={label} title={title(first)} onClick={() => show(first)}>
				{icon}
			</IconButton>
		);
	const status = (session: TaskBrowserSession) => {
		if (interactionKey(session)) return t("nav.taskBrowserWaiting");
		if (session.status === "failed") return t("nav.taskBrowserFailed");
		if (session.userControlled || session.handoff?.status === "user") return t("nav.taskBrowserPaused");
	};
	return (
		<Menu
			label={label}
			items={sessions.map((session) => ({ id: session.id, label: title(session), trailing: status(session) }))}
			side="top"
			align="start"
			wide
			surfaceClassName="max-h-[50vh] max-w-[80vw] overflow-y-auto"
			onSelect={(id) => {
				const session = sessions.find((item) => item.id === id);
				if (session) show(session);
			}}
			trigger={(props) => (
				<IconButton {...props} aria-label={label} title={label}>
					{icon}
				</IconButton>
			)}
		/>
	);
}
