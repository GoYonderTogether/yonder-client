import { cn, IconButton } from "@yonder/ui-components";
import { ChevronLeft } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import type { TabId } from "../navigation/routes.ts";
import { MOBILE_TABS } from "../navigation/routes.ts";
import { useSystemBack } from "../navigation/system-back.ts";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { useKeyboardDismiss } from "../responsive/use-keyboard-dismiss.ts";
import { useVisualViewport } from "../responsive/use-visual-viewport.ts";
import { AccountAvatarButton } from "./account-avatar-button.tsx";
import { DetailDock } from "./detail-dock.tsx";
import { FloatingLayerHost, FloatingLayerProvider, FloatingLayerSlot } from "./floating-layer.tsx";
import { workspaceCardInset, workspaceCardSurface } from "./frames.tsx";
import { MeLayers } from "./me-layers.tsx";
import type { MobileDockProps } from "./mobile-dock.tsx";
import { MobileDock } from "./mobile-dock.tsx";
import { PhoneSidebar, PhoneSidebarButton } from "./phone-sidebar.tsx";
import { Rail } from "./rail.tsx";
import { ShellProvider } from "./shell-context.tsx";
import type { SideStack } from "./side-layers.tsx";
import { SideRevealButton } from "./side-reveal-button.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";
import type { TabUnreadMap } from "./tab-unread.ts";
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
import { WorkViewsHost } from "./work-views.tsx";
import { RestoreWorkspaceList, useWorkspaceListFocus, WorkspaceListPane } from "./workspace-list-pane.tsx";

export interface ShellTab {
	current: TabId;
	onSelect: (tab: TabId) => void;
	labels: Record<TabId, string>;
	ariaLabel: string;
	mobileBot?: MobileDockProps["botTab"];
	unread?: TabUnreadMap;
}

export interface PhoneSidebarSlot {
	label: string;
	/** Rendered inside the sidebar; `close` dismisses it after a destination was chosen. */
	content: (close: () => void) => ReactNode;
}

export interface MeStack {
	list: ReactNode;
	pages: readonly { key: string; content: ReactNode }[];
	onClose: () => void;
	closeLabel: string;
}

export interface AppShellProps {
	tab: ShellTab;
	renderAvatar: (size: 24 | 28 | 32) => ReactNode;
	meLabel: string;
	settingsLabel: string;
	updateAction?: ReactNode;
	inviteAction?: ReactNode;
	onOpenMe: () => void;
	meOpen: boolean;
	me?: MeStack | undefined;
	/** The phone tab roots open this from their top-left button; without it they show the account avatar. */
	sidebar?: PhoneSidebarSlot | undefined;
	/** The right-hand side panel; the frame's top layer while it has a page. */
	side?: SideStack | undefined;
	desktop?: boolean;
	onBack: () => void;
	backLabel: string;
	showContentBack?: boolean;
	contentLeading?: ReactNode;
	/** Limit the conversation to reading width and give its side pane space only while open. */
	readingChat?: boolean;
	list: ReactNode | null;
	content: ReactNode;
	detailOpen: boolean;
	/** Whether the center is useful on its own, not just a placeholder beside the list. */
	workspaceContentAvailable?: boolean;
	composer: ReactNode | null;
	composerAttachmentOpen?: boolean;
	status?: ReactNode;
	workViews?: ReactNode;
	titlebarInset: boolean;
	brand: ReactNode;
	labels: { showList: string; hideList: string; resizeList: string };
	locationKey: string;
	onModeChange?: (mode: LayoutMode) => void;
	onSideCoverChange?: (covering: boolean) => void;
}

const FLOATING_STATUS_HEADER_MIN = 560;
/**
 * Host chrome stays stable while the same list and detail surfaces reflow into covering layers.
 * The floating-layer registry wraps the body from outside so the body's layout code is untouched.
 */
export function AppShell(props: AppShellProps) {
	return (
		<FloatingLayerProvider>
			<AppShellBody {...props} />
		</FloatingLayerProvider>
	);
}

function AppShellBody({
	tab,
	renderAvatar,
	meLabel,
	settingsLabel,
	updateAction,
	inviteAction,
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
	composerAttachmentOpen = false,
	status,
	workViews,
	titlebarInset,
	labels,
	onModeChange,
	onSideCoverChange,
}: AppShellProps) {
	const container = useRef<HTMLDivElement>(null);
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
	// Tasks have no dock tab on a phone: they are a page pushed from the sidebar, so Back leaves them.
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
	const floating = readingChat && !inlineSide && !meOpen && !sideRoot?.preserveOnResize;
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
	const keepChatRail = sideCover && titlebarInset && (tab.current === "ai" || tab.current === "people");
	const railBlocked = desktopSettingsOpen || (sideCover && !keepChatRail);
	const panesClass = cn("flex min-h-0 min-w-0 flex-1", (fillWorkspace || keepChatRail || floating) && "relative");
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
		desktop && side && !sideOpen && side.active ? <SideRevealButton side={side} container={container} /> : null;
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
	return (
		<div
			ref={container}
			data-layout-mode={mode}
			data-window-layout={windowMode}
			data-keyboard={keyboard || undefined}
			className="relative h-[var(--app-height,100dvh)] w-full overflow-hidden"
			style={{ top: "var(--app-offset-top, 0px)" }}
		>
			{status ? <FloatingLayerSlot id="status" priority={0} content={status} collapsed={null} /> : null}
			<div className={cn("yonder-chrome relative flex h-full w-full", phone && "flex-col")}>
				{!phone ? (
					<div
						inert={railBlocked}
						aria-hidden={railBlocked || undefined}
						className={desktopSettingsOpen && windowMode !== "wide" ? "invisible shrink-0" : "shrink-0"}
					>
						<Rail
							current={tab.current}
							onSelect={tab.onSelect}
							labels={tab.labels}
							ariaLabel={tab.ariaLabel}
							unread={tab.unread}
							renderAvatar={renderAvatar}
							onOpenMe={(event) => {
								if (desktop) meTrigger.current = event.currentTarget;
								toggleMe();
							}}
							meOpen={meOpen}
							meLabel={meLabel}
							settingsLabel={settingsLabel}
							updateAction={updateAction}
							inviteAction={inviteAction}
							titlebarInset={titlebarInset}
						/>
					</div>
				) : null}
				<div ref={pane.panes} className={panesClass}>
					<div className={fillWorkspace ? "contents" : "relative flex min-w-0 flex-1"}>
						{list ? (
							<WorkspaceListPane
								blocked={meOpen || covering || sideCover}
								hidden={manualFolded || foldedList || (desktop && covering)}
								mobileRoot={rootDock && !mainBotOpen}
								wide={wide && desktop}
								fillWidth={!wide || listCollapsed}
								width={listWidth}
								limit={listLimit}
								available={pane.available}
								fold={canFold ? foldWorkspaceList : undefined}
								onResize={pane.resize}
								onDragChange={pane.setDragging}
								resizeLabel={labels.resizeList}
							>
								<ShellProvider value={listChrome}>{list}</ShellProvider>
							</WorkspaceListPane>
						) : null}
						{/* The main Bot tab is a root, not the pushed detail that animates on exit. */}
						<GesturePanel
							key={mainBotOpen ? "main-bot-tab" : "detail"}
							open={detailOpen || !list}
							inline={wide || mainBotOpen}
							instantBack={phone}
							active={!meOpen && !sideCover && (wide ? !listCollapsed && !fillWorkspace : detailOpen || !list)}
							layerKey="detail"
							recedeBackground={!desktop}
							onBack={backFromContent}
							label={backLabel}
							className={cn("z-10", (listCollapsed || fillWorkspace) && "hidden", !phone && workspaceCardInset)}
						>
							<main
								data-work-views-area="content"
								data-mobile-root-surface={(rootDock && mainBotOpen) || undefined}
								className={cn(
									"relative flex min-h-0 flex-1 flex-col",
									phone ? "bg-[var(--color-bg-base)]" : workspaceCardSurface,
								)}
							>
								<ShellProvider value={contentChrome}>{content}</ShellProvider>
								{!phone && composer ? (
									<div
										ref={nativeComposer}
										data-native-composer
										className="relative shrink-0 px-[var(--spacing-4)] pb-[var(--spacing-4)]"
									>
										<div
											className={cn(
												"mx-auto w-full",
												readingChat
													? "max-w-[var(--width-reading)]"
													: wide && desktop
														? "max-w-[840px]"
														: "max-w-[760px]",
											)}
										>
											{composer}
										</div>
									</div>
								) : null}
								{phone && !mainBotOpen && !meOpen && (detailOpen || !list) ? (
									<MobileDock
										composer={composer}
										onHeightChange={setDockHeight}
										showTabs={false}
										current={tab.current}
										onSelect={tab.onSelect}
										labels={tab.labels}
										ariaLabel={tab.ariaLabel}
										botTab={tab.mobileBot}
										unread={tab.unread}
									/>
								) : null}
							</main>
						</GesturePanel>
						{pane.dragging && wide ? (
							<div
								aria-hidden="true"
								data-pane-drag-shield
								className="absolute inset-0 z-30 cursor-col-resize bg-transparent"
							/>
						) : null}
						<FloatingLayerHost
							inHeader={statusInHeader}
							startInset={statusStartInset}
							bottom={floatingBottom}
							containerRef={floatingLayer}
						/>
					</div>
					{side ? (
						<DetailDock
							{...{
								side,
								mode,
								desktop,
								singleChat,
								keepChatRail,
								inlineSide,
								splitSide,
								fillWorkspace,
								sideOpen,
								floating,
								sideWidth,
								rightLimit,
								sideDragging,
								setSideWidth,
								setSideDragging,
							}}
							onCollapse={() => {
								side.onCollapse();
								requestAnimationFrame(() =>
									container.current
										?.querySelector<HTMLButtonElement>("[data-detail-reveal]")
										?.focus({ preventScroll: true }),
								);
							}}
						/>
					) : null}
				</div>
				{rootDock ? (
					<MobileDock
						root
						inert={sideCover}
						composer={composer}
						onHeightChange={setDockHeight}
						showTabs={dockTab && !sideCover && !keyboard && !composerAttachmentOpen}
						current={tab.current}
						onSelect={tab.onSelect}
						labels={tab.labels}
						ariaLabel={tab.ariaLabel}
						botTab={tab.mobileBot}
						unread={tab.unread}
					/>
				) : null}
				<AnimatePresence>
					{meOpen && me ? (
						<MeLayers
							key="me"
							me={me}
							listLabels={labels}
							mode={windowMode}
							desktop={desktop}
							titlebarInset={titlebarInset}
							statusVisible={Boolean(status)}
							onBack={onBack}
							backButton={backButton}
							label={meLabel}
							scrollPositions={scrollPositions}
							covered={sideCover}
							sideWidth={inlineSide && sideOpen ? sideWidth : 0}
							detailAction={meOpen ? revealSide : null}
						/>
					) : null}
				</AnimatePresence>
			</div>
			{phone && sidebar && !meOpen ? (
				<PhoneSidebar
					open={sidebarOpen}
					onOpenChange={setSidebarOpen}
					label={sidebar.label}
					content={sidebar.content(() => setSidebarOpen(false))}
				/>
			) : null}
			{workViews ? (
				<WorkViewsHost phone={phone} blocked={meOpen || sideCover || pane.dragging || sideDragging}>
					{workViews}
				</WorkViewsHost>
			) : null}
		</div>
	);
}
