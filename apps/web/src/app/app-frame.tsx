import { Logo } from "@yonder/ui-components";
import { AppShell, locate, tabPath } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isMacDesktopShell } from "../lib/platform.ts";
import { FrameMeetingDockOverlays, FrameMeetingDockProviders, useFrameMeetingDock } from "./frame-meeting-dock.tsx";
import { FrameNavigationOverlays, FrameNavigationProviders, useFrameNavigation } from "./frame-navigation-provider.tsx";
import { FrameNotificationBridge, useFrameBridge } from "./frame-notification-bridge.tsx";
import { ReadingSourceProvider } from "./reading-source.tsx";

import { StorageRetentionNotice } from "./storage-retention-notice.tsx";

export function AppFrame() {
	return (
		<ReadingSourceProvider>
			<StorageRetentionNotice />
			<Frame />
		</ReadingSourceProvider>
	);
}

function Frame() {
	const { t } = useTranslation();
	const [botWorking, setBotWorking] = useState(false);
	const nav = useFrameNavigation();
	const dock = useFrameMeetingDock(nav);
	const bridge = useFrameBridge(nav, dock, botWorking, setBotWorking);
	const source = nav.settingsState?.tabLocation?.split(/[?#]/)[0];
	const fromChat = Boolean(
		nav.taskSelection &&
			nav.taskSelection !== "new" &&
			(nav.settingsState?.fromBotActivity || (source && locate(source)?.tab === "ai")),
	);
	// Memory and People keep a usable content pane even without a selected detail.
	const workspaceContentAvailable =
		bridge.hasContent && (nav.tab === "memory" || nav.tab === "people" || nav.detailOpen);

	return (
		<FrameNavigationProviders nav={nav}>
			<FrameMeetingDockProviders dock={dock}>
				<FrameNotificationBridge nav={nav} watchedConversationId={bridge.watchedConversationId}>
					<AppShell
						tab={bridge.tabConfig}
						desktop={nav.desktop}
						meLabel={t("nav.me")}
						settingsLabel={t("nav.settings")}
						railActions={bridge.railActions}
						onOpenMe={() => nav.navigation.open(nav.splitMe ? nav.meEntry : "/me")}
						meOpen={nav.meOpen}
						me={bridge.me}
						side={bridge.side}
						onBack={nav.back}
						backLabel={t(nav.visitsRoute ? "visits.incomingBack" : "app.back")}
						contentOnly={nav.memoryView.kind === "file"}
						showContentBack={nav.showContentBack}
						startWithListFolded={fromChat}
						list={bridge.list}
						content={bridge.content}
						detailOpen={nav.detailOpen}
						workspaceContentAvailable={workspaceContentAvailable}
						composer={dock.preset.drawerOpen ? null : dock.dock}
						actionOnly={Boolean(dock.recordDock.action)}
						hideMobileTabs={dock.hideMobileTabs}
						headerStatus={
							!dock.preset.drawerOpen && !(nav.phone && nav.meOpen) && dock.recordingSurface.recordingPresent
								? dock.recordingSurface.status
								: null
						}
						status={
							!dock.preset.drawerOpen && !dock.recordingSurface.recordingPresent ? dock.recordingSurface.status : null
						}
						titlebarInset={isMacDesktopShell()}
						brand={<Logo size={32} title={t("app.name")} />}
						labels={{ showList: t("nav.showList"), hideList: t("nav.hideList"), resizeList: t("nav.resizeList") }}
						locationKey={
							nav.tab === "tasks" && nav.selection === null
								? tabPath(nav.tab)
								: (nav.tabLocation.split(/[?#]/)[0] ?? tabPath(nav.tab))
						}
						onModeChange={nav.setLayoutMode}
						onSideCoverChange={nav.setSideCover}
					/>
					<FrameMeetingDockOverlays nav={nav} dock={dock} />
					<FrameNavigationOverlays nav={nav} />
				</FrameNotificationBridge>
			</FrameMeetingDockProviders>
		</FrameNavigationProviders>
	);
}
