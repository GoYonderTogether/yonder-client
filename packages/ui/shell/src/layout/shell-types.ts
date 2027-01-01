import type { ReactNode } from "react";
import type { TabId, TabLabels } from "../navigation/routes.ts";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import type { MobileDockProps } from "./mobile-dock.tsx";
import type { SideStack } from "./side-layers.tsx";
import type { TabUnreadMap } from "./tab-unread.ts";

export interface ShellTab {
	current: TabId;
	onSelect: (tab: TabId) => void;
	labels: TabLabels;
	ariaLabel: string;
	mobileBot?: MobileDockProps["botTab"];
	unread?: TabUnreadMap;
}

export interface MeStack {
	standaloneLabel?: string | undefined;
	list: ReactNode;
	pages: readonly { key: string; content: ReactNode }[];
	onClose: () => void;
	closeLabel: string;
}

export interface AppShellProps {
	tab: ShellTab;
	meLabel: string;
	settingsLabel: string;
	railActions?: ReactNode;
	onOpenMe: () => void;
	meOpen: boolean;
	me?: MeStack | undefined;
	/** The right-hand side panel; the frame's top layer while it has a page. */
	side?: SideStack | undefined;
	desktop?: boolean;
	onBack: () => void;
	backLabel: string;
	showContentBack?: boolean;
	/** A cross-workspace opener may hide the unrelated list for just this visit. */
	startWithListFolded?: boolean;
	/** Keep the list mounted for Back while a document takes the workspace. */
	contentOnly?: boolean;
	contentLeading?: ReactNode;
	/** Limit the conversation to reading width and give its side pane space only while open. */
	readingChat?: boolean;
	list: ReactNode | null;
	content: ReactNode;
	detailOpen: boolean;
	/** Whether the center is useful on its own, not just a placeholder beside the list. */
	workspaceContentAvailable?: boolean;
	composer: ReactNode | null;
	/** A single floating action lets the page scroll and receive taps beside it. */
	actionOnly?: boolean;
	hideMobileTabs?: boolean;
	status?: ReactNode;
	/** Compact action next to the current page title. Pages without a title reserve their own row. */
	headerStatus?: ReactNode;
	titlebarInset: boolean;
	brand: ReactNode;
	labels: { showList: string; hideList: string; resizeList: string };
	locationKey: string;
	onModeChange?: (mode: LayoutMode) => void;
	onSideCoverChange?: (covering: boolean) => void;
}
