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
import { useChromeSize } from "./use-chrome-size.ts";
import { useDesktopListLayout } from "./use-desktop-list-layout.ts";
import { DETAIL_WIDTH, fitPanes, usePaneLayout } from "./use-pane-layout.ts";
import { useWorkspaceListFocus } from "./workspace-list-pane.tsx";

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
	const { mode, canFold, manualFolded, foldList, unfoldList } = useDesktopListLayout(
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
	const covering = !wide && detailOpen;
	const sidePages = side?.tabs.find((item) => item.key === side.active)?.pages;
	const sideRoot = sidePages?.[0];
	const sideOpen = Boolean(side?.expanded);
	const [preferredSideWidth, setSideWidth] = useState<number>();
	const [sideDragging, setSideDragging] = useState(false);

	const { rightLimit, sideWidth, splitSide, fillWorkspace, listCollapsed, listLimit, listWidth } = fitPanes({
		desktop,
		wide,
		hasList: Boolean(list) && !manualFolded,
		sideOpen,
		cover: Boolean(sideRoot?.cover) || (meOpen && !wide),
		fill: Boolean(list && sideRoot?.fillWorkspace && !meOpen),
		preferredSideWidth:
			preferredSideWidth ?? sideRoot?.preferredWidth ?? (tab.current === "ai" ? undefined : DETAIL_WIDTH),
		...(readingChat ? { workspaceMin: 800 } : {}),
		pane,
	});
	const inlineSide = splitSide || fillWorkspace;
	const sideCover = sideOpen && !inlineSide;
	const floating = desktop && !inlineSide && !meOpen && !sideRoot?.cover && !sideRoot?.preserveOnResize;

	const statusStartInset = wide && list && !manualFolded && !listCollapsed ? listWidth : 0;
	const statusWidth = pane.available - statusStartInset - (splitSide && sideOpen ? sideWidth : 0);
	const statusInHeader = wide && !fillWorkspace && statusWidth >= FLOATING_STATUS_HEADER_MIN;
	const floatingLayer = useChromeSize("--floating-status-height", !statusInHeader, undefined, true);
	const desktopSettingsOpen = desktop && meOpen && Boolean(me);
	const chatOverlay = floating && tab.current === "ai" && !list;
	const keepChatRail = sideCover && tab.current === "ai" && (titlebarInset || chatOverlay);
	const railBlocked = desktopSettingsOpen || (sideCover && !keepChatRail);
	const composerOnSide = sideOpen && sidePages?.at(-1)?.useComposer;
	const overDock = !meOpen && !sideCover && !composerOnSide && (phone || Boolean(composer));
	const composerOnList = Boolean(list && !manualFolded && (listCollapsed || fillWorkspace || (!wide && !detailOpen)));
	const keyboard = useVisualViewport(container, phone);
	const rootDock = phone && !meOpen && (mainBotOpen || (!covering && Boolean(list)));
	// The measured dock also includes the mobile tabs and the growing composer on the web.
	const statusBottom = phone ? `${dockHeight}px` : `calc(${dockHeight}px + var(--spacing-4))`;
	const floatingBottom = overDock
		? String(statusBottom)
		: "calc(var(--dock-bottom-inset, var(--safe-area-bottom, env(safe-area-inset-bottom))) + var(--spacing-2))";

	useKeyboardDismiss(container, keyboard);
	useEffect(() => onModeChange?.(mode), [onModeChange, mode]);
	useEffect(() => onSideCoverChange?.(sideCover), [onSideCoverChange, sideCover]);
	useSystemBack();
	useEffect(() => {
		if (desktopSettingsOpen) return;
		meTrigger.current?.focus({ preventScroll: true });
		meTrigger.current = null;
	}, [desktopSettingsOpen]);

	const focusAfterLayout = useWorkspaceListFocus(container, manualFolded);
	const restoreList = () => {
		focusAfterLayout("splitter");
		unfoldList();
	};
	const foldWorkspaceList = () => {
		if (!canFold) return;
		focusAfterLayout("restore");
		foldList();
	};
	const backButton = (
		<IconButton aria-label={backLabel} size="sm" onClick={onBack}>
			<ChevronLeft aria-hidden="true" />
		</IconButton>
	);
	const toggleMe = meOpen && me ? me.onClose : onOpenMe;
	const revealSide =
		desktop && side && !sideOpen && side.active ? <SideRevealButton side={side} container={container} /> : null;
	const resumeInChat = !meOpen && tab.current === "ai" && composer ? revealSide : null;
	const revealOnList = Boolean(list && (listCollapsed || (!wide && !detailOpen) || !content));
	const showListButton = manualFolded ? (
		<SidebarToggleButton
			data-restore-workspace-list
			side="left"
			label={labels.showList}
			expanded={false}
			onClick={restoreList}
		/>
	) : null;
	const sidebarButton = sidebar ? (
		<PhoneSidebarButton label={sidebar.label} expanded={sidebarOpen} onOpen={() => setSidebarOpen(true)} />
	) : (
		<AccountAvatarButton label={meLabel} expanded={meOpen} onOpen={toggleMe} avatar={renderAvatar(28)} />
	);

	const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null);
	const statusHost = props.headerStatus && !meOpen && !sideCover ? setHeaderHost : undefined;
	const listChrome = {
		headerStatusHost: revealOnList ? statusHost : undefined,
		mode,
		desktop,
		left: phone ? (
			dockTab ? (
				sidebarButton
			) : (
				backButton
			)
		) : canFold && !manualFolded ? (
			<SidebarToggleButton side="left" label={labels.hideList} expanded onClick={foldWorkspaceList} />
		) : null,
		detailAction: !meOpen && revealOnList ? revealSide : null,
		meOpen: false,
		scroll: { key: tab.current, positions: scrollPositions },
	};
	const contentChrome = {
		detail: { path: props.locationKey, onBack, active: !meOpen && !sideCover && detailOpen },
		headerStatusHost: revealOnList ? undefined : statusHost,
		contentCovered: chatOverlay && sideOpen,
		readingChat,
		mode,
		desktop,
		left:
			contentLeading ??
			(manualFolded
				? showListButton
				: mainBotOpen
					? sidebarButton
					: (!wide && (!desktop || list)) || showContentBack
						? backButton
						: null),
		detailAction: !meOpen && !revealOnList && !resumeInChat ? revealSide : null,
		meOpen: false,
	};

	const collapseSide = () => {
		const editor = () => container.current?.querySelector<HTMLTextAreaElement>("[data-native-composer] textarea");
		const previous = composerOnSide ? editor() : null;
		side?.onCollapse();
		requestAnimationFrame(() => {
			if (previous) {
				const next = editor();
				next?.focus({ preventScroll: true });
				if (next?.value === previous.value) next.setSelectionRange(previous.selectionStart, previous.selectionEnd);
			} else
				container.current?.querySelector<HTMLButtonElement>("[data-detail-reveal]")?.focus({ preventScroll: true });
		});
	};

	return {
		meTrigger,
		pane,
		mode,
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
		composerOnList,
		composerOnSide,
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
		listCollapsed,
		listLimit,
		listWidth,
		statusStartInset,
		statusInHeader,
		floatingLayer,
		desktopSettingsOpen,
		keepChatRail,
		chatOverlay,
		resumeInChat,
		railBlocked,
		keyboard,
		rootDock,
		floatingBottom,
		foldWorkspaceList,
		backButton,
		toggleMe,
		revealSide,
		headerHost,
		listChrome,
		contentChrome,
		collapseSide,
	};
}

export type ShellLayoutState = ReturnType<typeof useShellLayout>;
