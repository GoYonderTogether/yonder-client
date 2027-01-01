import { IconButton } from "@yonder/ui-components";
import { ChevronLeft, Settings } from "lucide-react";
import { type MouseEventHandler, type RefObject, useContext, useEffect, useId, useRef, useState } from "react";
import { useSystemBack } from "../navigation/system-back.ts";
import { useKeyboardDismiss } from "../responsive/use-keyboard-dismiss.ts";
import { useVisualViewport } from "../responsive/use-visual-viewport.ts";
import { SettingsHintContext } from "./shell-context.tsx";
import type { AppShellProps } from "./shell-types.ts";
import { SideRevealButton } from "./side-reveal-button.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";
import { useChromeSize } from "./use-chrome-size.ts";
import { useDesktopListLayout } from "./use-desktop-list-layout.ts";
import { DETAIL_WIDTH, fitPanes, usePaneLayout } from "./use-pane-layout.ts";
import { useWorkspaceListFocus } from "./workspace-list-pane.tsx";

const FLOATING_STATUS_HEADER_MIN = 560;

function SettingsButton({ label, onClick }: { label: string; onClick: MouseEventHandler<HTMLButtonElement> }) {
	const hint = useContext(SettingsHintContext);
	const description = useId();
	return (
		<IconButton size="sm" aria-label={label} aria-describedby={hint ? description : undefined} onClick={onClick}>
			<Settings aria-hidden="true" />
			{hint && (
				<span data-settings-hint id={description}>
					<span>{hint}</span>
				</span>
			)}
		</IconButton>
	);
}

/**
 * Derives the shared responsive state, pane dimensions, and chrome slots consumed by
 * `DesktopShell` and `MobileShell`.
 */
export function useShellLayout(props: AppShellProps, container: RefObject<HTMLDivElement | null>) {
	const {
		tab,
		settingsLabel,
		onOpenMe,
		meOpen,
		me,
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
	const {
		mode,
		canFold,
		manualFolded: userFolded,
		foldList,
		unfoldList,
	} = useDesktopListLayout(
		container,
		desktop,
		tab.current,
		Boolean(list) && !readingChat && !meOpen,
		workspaceContentAvailable,
	);
	const scrollPositions = useRef<Record<string, number>>({});
	const wide = mode === "wide";
	const transientList = canFold && props.startWithListFolded;
	const [revealedAt, setRevealedAt] = useState<string>();
	useEffect(() => {
		if (!props.startWithListFolded || props.locationKey !== revealedAt) setRevealedAt(undefined);
	}, [props.startWithListFolded, props.locationKey, revealedAt]);
	const manualFolded =
		(transientList ? revealedAt !== props.locationKey : userFolded) || (wide && props.contentOnly === true);
	const phone = mode === "mobile";
	const mainBotOpen = phone && Boolean(tab.mobileBot?.active);
	const hasParent = showContentBack || props.contentOnly || (detailOpen && !mainBotOpen);
	const contentRoot = !list && !hasParent;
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
		fill: Boolean(sideRoot?.fillWorkspace && !meOpen),
		preferredSideWidth:
			preferredSideWidth ?? sideRoot?.preferredWidth ?? (tab.current === "ai" ? undefined : DETAIL_WIDTH),
		...(readingChat ? { workspaceMin: 800 } : sideRoot?.workspaceMin ? { workspaceMin: sideRoot.workspaceMin } : {}),
		pane,
	});
	const inlineSide = splitSide || fillWorkspace;
	const sideCover = sideOpen && !inlineSide;
	const fullPage = desktop && !meOpen && (fillWorkspace || sideCover);

	const statusStartInset = wide && list && !manualFolded && !listCollapsed && !fillWorkspace ? listWidth : 0;
	const statusWidth = pane.available - statusStartInset - (splitSide && sideOpen ? sideWidth : 0);
	const statusInHeader = wide && !fillWorkspace && statusWidth >= FLOATING_STATUS_HEADER_MIN;
	const floatingLayer = useChromeSize("--floating-status-height", !statusInHeader, undefined, true);
	const desktopSettingsOpen = desktop && meOpen && Boolean(me);
	const keepChatComposer = fullPage && sideCover && tab.current === "ai" && !list && !sideRoot?.cover;
	const keepChatRail = sideCover && (fullPage || (tab.current === "ai" && titlebarInset));
	const railBlocked = desktopSettingsOpen || (sideCover && !keepChatRail);
	const composerOnSide = sideOpen && sidePages?.at(-1)?.useComposer && (!phone || sidePages.at(-1)?.fillWorkspace);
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
	useEffect(() => onSideCoverChange?.(sideCover || fillWorkspace), [onSideCoverChange, sideCover, fillWorkspace]);
	useSystemBack();
	useEffect(() => {
		if (meOpen) return;
		meTrigger.current?.focus({ preventScroll: true });
		meTrigger.current = null;
	}, [meOpen]);

	const focusAfterLayout = useWorkspaceListFocus(container, manualFolded);
	const restoreList = () => {
		focusAfterLayout("splitter");
		if (transientList) setRevealedAt(props.locationKey);
		else unfoldList();
	};
	const foldWorkspaceList = () => {
		if (!canFold) return;
		focusAfterLayout("restore");
		if (transientList) setRevealedAt(undefined);
		else foldList();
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
	const settingsButton = (
		<SettingsButton
			label={settingsLabel}
			onClick={(event) => {
				meTrigger.current = event.currentTarget;
				onOpenMe();
			}}
		/>
	);

	const [headerHost, setHeaderHost] = useState<HTMLDivElement | null>(null);
	const statusHost = props.headerStatus && !meOpen && !sideCover ? setHeaderHost : undefined;
	const listChrome = {
		headerStatusHost: revealOnList ? statusHost : undefined,
		mode,
		desktop,
		left:
			canFold && !manualFolded ? (
				<SidebarToggleButton side="left" label={labels.hideList} expanded onClick={foldWorkspaceList} />
			) : null,
		detailAction: !meOpen && revealOnList ? revealSide : null,
		meOpen: false,
		scroll: { key: tab.current, positions: scrollPositions },
	};
	const contentChrome = {
		// A root list can fill the workspace, then move to the list pane when its detail opens.
		...(contentRoot ? { scroll: listChrome.scroll } : {}),
		detail: { path: props.locationKey, onBack, active: !meOpen && !sideCover && detailOpen },
		headerStatusHost: revealOnList ? undefined : statusHost,
		contentCovered: keepChatComposer,
		listVisible: Boolean(wide && list && !manualFolded && !fillWorkspace),
		readingChat,
		mode,
		desktop,
		left:
			contentLeading ??
			(props.contentOnly ? (
				backButton
			) : manualFolded ? (
				transientList && showContentBack ? (
					<>
						{backButton}
						{showListButton}
					</>
				) : (
					showListButton
				)
			) : showContentBack ? (
				backButton
			) : mainBotOpen ? (
				settingsButton
			) : !wide && hasParent ? (
				backButton
			) : null),
		detailAction: !meOpen && !revealOnList && !resumeInChat ? revealSide : null,
		meOpen: false,
	};

	const dismissSide = () => {
		const editor = () => container.current?.querySelector<HTMLTextAreaElement>("[data-native-composer] textarea");
		const previous = composerOnSide ? editor() : null;
		if (fullPage) {
			side?.onBack();
			if (!previous || document.activeElement !== previous) return;
		} else side?.onCollapse();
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
		contentRoot,
		setDockHeight,
		composerOnList,
		composerOnSide,
		covering,
		sideOpen,
		inlineSide,
		sideCover,
		fillWorkspace,
		splitSide,
		fullPage,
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
		keepChatComposer,
		composerInset: keepChatComposer && !composerOnSide && composer ? dockHeight : 0,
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
		dismissSide,
	};
}

export type ShellLayoutState = ReturnType<typeof useShellLayout>;
