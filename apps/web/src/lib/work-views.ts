import type { WorkView } from "@yonder/ui-shell";
import { useEffect, useState } from "react";
import { webPreviewUrl } from "./document-navigation.ts";
import { supportsDesktopBrowser } from "./platform.ts";
import { observeTaskBrowserState, openTaskBrowserSession, type TaskBrowserSession } from "./task-browser.ts";

const EMPTY_VIEWS: readonly WorkView[] = [];

function browserView(session: TaskBrowserSession): WorkView {
	return {
		id: `task-browser:${session.id}`,
		kind: "browser",
		scope: "local",
		title: session.title || (session.url ? webPreviewUrl(session.url)?.host : undefined) || null,
		status:
			session.pendingOrigin || session.handoff?.status === "requested"
				? "waiting"
				: session.status === "failed"
					? "failed"
					: session.userControlled || session.handoff?.status === "user"
						? "paused"
						: "running",
		open: () => openTaskBrowserSession(session),
	};
}

export function useWorkViews(ownerId: string | undefined): readonly WorkView[] {
	const [snapshot, setSnapshot] = useState({ ownerId, views: EMPTY_VIEWS });
	if (snapshot.ownerId !== ownerId) setSnapshot({ ownerId, views: EMPTY_VIEWS });

	useEffect(() => {
		if (!ownerId || !supportsDesktopBrowser()) return;
		return observeTaskBrowserState(({ sessions }) => setSnapshot({ ownerId, views: sessions.map(browserView) }));
	}, [ownerId]);

	return snapshot.ownerId === ownerId ? snapshot.views : EMPTY_VIEWS;
}
