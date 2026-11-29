import { WorkViews } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useWorkViews } from "../lib/work-views.ts";

import { TaskBrowserEntry } from "./task-browser-entry.tsx";
import { useDesktopLinkPreview } from "./use-desktop-link-preview.tsx";
import type { DetailTabs } from "./use-detail-tabs.ts";

export function AppWorkViews({
	ownerId,
	conversationId,
	open,
}: {
	ownerId: string | undefined;
	conversationId: string | undefined;
	open: DetailTabs["open"];
}) {
	useDesktopLinkPreview(open);
	const { t } = useTranslation();
	const views = useWorkViews(ownerId);
	return (
		<>
			{ownerId ? <TaskBrowserEntry key={ownerId} conversationId={conversationId} open={open} /> : null}
			<WorkViews
				views={views}
				labels={{
					trigger: t("nav.openWorkViews"),
					list: t("nav.activeWorkViews"),
					open: (title) => t("nav.previewWorkView", { title }),
					browser: t("nav.workViewBrowser"),
					desktop: t("nav.workViewDesktop"),
					running: t("nav.workViewRunning"),
					waiting: t("nav.workViewWaiting"),
					paused: t("nav.workViewPaused"),
					failed: t("nav.workViewFailed"),
				}}
			/>
		</>
	);
}
