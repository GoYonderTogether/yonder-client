import { IconButton } from "@yonder/ui-components";
import { ChevronLeft } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { TabId } from "../navigation/routes.ts";
import { MOBILE_TABS } from "../navigation/routes.ts";
import { useSystemBack } from "../navigation/system-back.ts";
import { useKeyboardDismiss } from "../responsive/use-keyboard-dismiss.ts";
import { useVisualViewport } from "../responsive/use-visual-viewport.ts";
import { AccountAvatarButton } from "./account-avatar-button.tsx";
import type { AppShellProps } from "./app-shell.tsx";
import { PhoneSidebarButton } from "./phone-sidebar.tsx";
import { SideRevealButton } from "./side-reveal-button.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";
import { TOP_BAR_ICON } from "./top-bar.tsx";
import { useChromeSize } from "./use-chrome-size.ts";
import { useDesktopListLayout } from "./use-desktop-list-layout.ts";
import {
	DETAIL_MIN,
	DETAIL_WIDTH,
	fitPanes,
	READING_CHAT_PANE_MIN,
	usePaneLayout,
	WORKSPACE_MIN,
} from "./use-pane-layout.ts";
import { useSideResizeVisibility } from "./use-side-resize-visibility.ts";
import { RestoreWorkspaceList, useWorkspaceListFocus } from "./workspace-list-pane.tsx";

const FLOATING_STATUS_HEADER_MIN = 560;

/**
 * Derives the shared responsive state, pane dimensions, and chrome slots consumed by
 * `DesktopShell` and `MobileShell`.
 */
export function useShellLayout(props: AppShellProps, container: RefObject<HTMLDivElement | null>) {
	const {
		tab,
		renderAvatar,
		meLabel,
		onOpenMe,
		meOpen,
		me,
		sidebar,
		side,
		desktop = false,
		onBack,
		backLabel,
		showContentBack,
		contentLeading,
		readingChat = false,
		list,
		content,
		detailOpen,
		workspaceContentAvailable = detailOpen && Boolean(content),
		composer,
		titlebarInset,
		labels,
		onModeChange,
		onSideCoverChange,
	} = props;

	const meTrigger = useRef<HTMLButtonElement>(null);
	const pane = usePaneLayout(desktop);
	const { windowMode, mode, singleChat, canFold, manualFolded, foldList, unfoldList } = useDesktopListLayout(
		container,
		desktop,
		tab.current,
		Boolean(list) && !readingChat && !meOpen,
		workspaceContentAvailable,
	);
	const scrollPositions = useRef<Record<string, number>>({});
	const wide = mode === "wide";
	const phone = mode === "mobile";
	const mainBotOpen = phone && Boolean(tab.mobileBot?.active);
	const [sidebarOpen, setSidebarOpen] = useState(false);
	const dockTab = (MOBILE_TABS as readonly TabId[]).includes(tab.current);
	const [dockHeight, setDockHeight] = useState(0);
	const nativeComposer = useChromeSize("--native-dock-height", !phone && Boolean(composer), setDockHeight);
	const covering = !wide && detailOpen;
	const sideRoot = side?.tabs.find((item) => item.key === side.active)?.pages[0];
	const readingSideFits = !readingChat || pane.available >= READING_CHAT_PANE_MIN + DETAIL_WIDTH;
	const sideOpen = useSideResizeVisibility(desktop, wide && readingSideFits, meOpen, side, sideRoot);
	const inlineSide =
		desktop &&
		!singleChat &&
		!sideRoot?.cover &&
		readingSideFits &&
		pane.available >= DETAIL_MIN + WORKSPACE_MIN &&
		(!meOpen || wide);
	const sideCover = sideOpen && !inlineSide;
	const fillWorkspace = wide && inlineSide && sideOpen && !meOpen && Boolean(list && sideRoot?.fillWorkspace);
	const splitSide = inlineSide && !fillWorkspace;
	const floating = !inlineSide && !meOpen && (side?.externalToggle || (readingChat && !sideRoot?.preserveOnResize));
	const [preferredSideWidth, setSideWidth] = useState<number>();
	const [sideDragging, setSideDragging] = useState(false);

	const { rightLimit, sideWidth, foldedList, listCollapsed, listLimit, listWidth } = fitPanes({
		desktop,
		wide,
		hasList: Boolean(list) && !manualFolded,
		allowListFold: workspaceContentAvailable,
		sideOpen,
		splitSide,
		inlineSide,
		fillWorkspace,
		preferredSideWidth: preferredSideWidth ?? sideRoot?.preferredWidth ?? DETAIL_WIDTH,
		workspaceMin: readingChat ? READING_CHAT_PANE_MIN : WORKSPACE_MIN,
		pane,
	});

	const statusStartInset = wide && list && !manualFolded && !foldedList && !listCollapsed ? listWidth : 0;
	const statusWidth = pane.available - statusStartInset - (splitSide && sideOpen ? sideWidth : 0);
	const statusInHeader = wide && !fillWorkspace && statusWidth >= FLOATING_STATUS_HEADER_MIN;
	const floatingLayer = useChromeSize("--floating-status-height", !statusInHeader, undefined, true);
	const desktopSettingsOpen = desktop && meOpen && Boolean(me);
	const keepChatRail = sideCover && titlebarInset && tab.current === "ai";
	const railBlocked = desktopSettingsOpen || (sideCover && !keepChatRail);
	const overDock = !meOpen && !sideCover && (phone || (!!composer && (wide ? !listCollapsed : detailOpen || !list)));
	const keyboard = useVisualViewport(container, phone);
	const rootDock = phone && !meOpen && (mainBotOpen || (!covering && Boolean(list)));
	const statusBottom = phone
		? rootDock
			? "var(--native-root-dock-height, 0px)"
			: dockHeight
		: `calc(${dockHeight}px + var(--spacing-4))`;
	const floatingBottom = overDock
		? String(statusBottom)
		: "calc(var(--dock-bottom-inset, var(--safe-area-bottom, env(safe-area-inset-bottom))) + var(--spacing-2))";

	useKeyboardDismiss(container, keyboard);
	useEffect(() => onModeChange?.(windowMode), [onModeChange, windowMode]);
	useEffect(() => onSideCoverChange?.(sideCover), [onSideCoverChange, sideCover]);
	useSystemBack();
	useEffect(() => {
		if (desktopSettingsOpen) return;
		meTrigger.current?.focus({ preventScroll: true });
		meTrigger.current = null;
	}, [desktopSettingsOpen]);

	const focusAfterLayout = useWorkspaceListFocus(container, manualFolded, foldedList);
	const restoreList = () => {
		focusAfterLayout("splitter");
		if (manualFolded) unfoldList();
		else side?.onCollapse();
	};
	const foldWorkspaceList = () => {
		if (!canFold) return;
		focusAfterLayout("restore");
		if (sideOpen) side?.onCollapse();
		foldList();
	};
	const backFromContent = singleChat ? restoreList : onBack;
	const backButton = (
		<IconButton aria-label={backLabel} size="sm" onClick={backFromContent}>
			<ChevronLeft {...TOP_BAR_ICON} aria-hidden="true" />
		</IconButton>
	);
	const toggleMe = meOpen && me ? me.onClose : onOpenMe;
	const revealSide =
		desktop && side && !side.externalToggle && !sideOpen && side.active ? (
			<SideRevealButton side={side} container={container} />
		) : null;
	const revealOnList = Boolean(list && (listCollapsed || (!wide && !detailOpen) || !content));
	const showListButton =
		list && (manualFolded || foldedList) ? (
			<RestoreWorkspaceList
				label={singleChat ? backLabel : labels.showList}
				back={singleChat}
				onRestore={restoreList}
			/>
		) : null;
	const sidebarButton = sidebar ? (
		<PhoneSidebarButton label={sidebar.label} expanded={sidebarOpen} onOpen={() => setSidebarOpen(true)} />
	) : (
		<AccountAvatarButton label={meLabel} expanded={meOpen} onOpen={toggleMe} avatar={renderAvatar(28)} />
	);

	const listChrome = {
		mode,
		desktop,
		left: phone ? (
			dockTab ? (
				sidebarButton
			) : (
				backButton
			)
		) : canFold && !manualFolded && !foldedList ? (
			<SidebarToggleButton side="left" label={labels.hideList} expanded onClick={foldWorkspaceList} />
		) : null,
		detailAction: !meOpen && revealOnList ? revealSide : null,
		meOpen: false,
		scroll: { key: tab.current, positions: scrollPositions },
	};
	const contentChrome = {
		readingChat,
		mode,
		desktop,
		left:
			contentLeading ??
			(manualFolded
				? showListButton
				: mainBotOpen
					? sidebarButton
					: !wide || showContentBack
						? backButton
						: showListButton),
		detailAction: !meOpen && !revealOnList ? revealSide : null,
		meOpen: false,
	};

	const collapseSide = () => {
		side?.onCollapse();
		requestAnimationFrame(() =>
			container.current?.querySelector<HTMLButtonElement>("[data-detail-reveal]")?.focus({ preventScroll: true }),
		);
	};

	return {
		meTrigger,
		pane,
		windowMode,
		mode,
		singleChat,
		canFold,
		manualFolded,
		scrollPositions,
		wide,
		phone,
		mainBotOpen,
		sidebarOpen,
		setSidebarOpen,
		dockTab,
		setDockHeight,
		nativeComposer,
		covering,
		sideOpen,
		inlineSide,
		sideCover,
		fillWorkspace,
		splitSide,
		floating,
		sideWidth,
		rightLimit,
		sideDragging,
		setSideWidth,
		setSideDragging,
		foldedList,
		listCollapsed,
		listLimit,
		listWidth,
		statusStartInset,
		statusInHeader,
		floatingLayer,
		desktopSettingsOpen,
		keepChatRail,
		railBlocked,
		keyboard,
		rootDock,
		floatingBottom,
		foldWorkspaceList,
		backFromContent,
		backButton,
		toggleMe,
		revealSide,
		listChrome,
		contentChrome,
		collapseSide,
	};
}

export type ShellLayoutState = ReturnType<typeof useShellLayout>;
