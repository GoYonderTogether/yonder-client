import { cn } from "@yonder/ui-components";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import type { TabId } from "../navigation/routes.ts";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { DetailDock } from "./detail-dock.tsx";
import { FloatingLayerHost, FloatingLayerProvider, FloatingLayerSlot } from "./floating-layer.tsx";
import { workspaceCardInset, workspaceCardSurface } from "./frames.tsx";
import { MeLayers } from "./me-layers.tsx";
import type { MobileDockProps } from "./mobile-dock.tsx";
import { MobileDock } from "./mobile-dock.tsx";
import { PhoneSidebar } from "./phone-sidebar.tsx";
import { Rail } from "./rail.tsx";
import { ShellProvider } from "./shell-context.tsx";
import type { SideStack } from "./side-layers.tsx";
import type { TabUnreadMap } from "./tab-unread.ts";
import { useChromeSize } from "./use-chrome-size.ts";
import { useShellLayout } from "./use-shell-layout.tsx";
import { WorkViewsHost } from "./work-views.tsx";
import { WorkspaceListPane } from "./workspace-list-pane.tsx";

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
	/** Compact action next to the current page title. Pages without a title reserve their own row. */
	headerStatus?: ReactNode;
	workViews?: ReactNode;
	titlebarInset: boolean;
	brand: ReactNode;
	labels: { showList: string; hideList: string; resizeList: string };
	locationKey: string;
	onModeChange?: (mode: LayoutMode) => void;
	onSideCoverChange?: (covering: boolean) => void;
}

/**
 * Host chrome stays stable while the same list and detail surfaces reflow into covering layers.
 * Derived layout logic lives in `useShellLayout`; the workspace subtree stays mounted across
 * mobile/desktop resizes so active form inputs and focus survive window-width transitions.
 */
export function AppShell(props: AppShellProps) {
	return (
		<FloatingLayerProvider>
			<AppShellBody {...props} />
		</FloatingLayerProvider>
	);
}

function AppShellBody(props: AppShellProps) {
	const container = useRef<HTMLDivElement>(null);
	const layout = useShellLayout(props, container);
	const {
		tab,
		renderAvatar,
		meLabel,
		settingsLabel,
		updateAction,
		inviteAction,
		meOpen,
		me,
		sidebar,
		side,
		desktop = false,
		onBack,
		backLabel,
		readingChat = false,
		list,
		content,
		detailOpen,
		composer,
		composerAttachmentOpen = false,
		status,
		headerStatus,
		workViews,
		titlebarInset,
		labels,
	} = props;

	const {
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
		floating,
		sideWidth,
		sideDragging,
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
		listChrome,
		contentChrome,
	} = layout;

	const dock =
		!phone && composer ? (
			<WorkspaceComposer onHeightChange={setDockHeight} reading={readingChat}>
				{resumeInChat ? <div className="flex justify-end pb-[var(--spacing-2)]">{resumeInChat}</div> : null}
				{composer}
			</WorkspaceComposer>
		) : null;
	const panesClass = cn("flex min-h-0 min-w-0 flex-1", (fillWorkspace || keepChatRail || floating) && "relative");

	return (
		<div
			ref={container}
			data-layout-mode={mode}
			data-window-layout={mode}
			data-keyboard={keyboard || undefined}
			className="relative flex h-[var(--app-height,100dvh)] w-full flex-col overflow-hidden"
			style={{ top: "var(--app-offset-top, 0px)" }}
		>
			{status ? <FloatingLayerSlot id="status" priority={0} content={status} collapsed={null} /> : null}
			{headerStatus ? (
				layout.headerHost ? (
					createPortal(headerStatus, layout.headerHost)
				) : (
					<div
						data-header-status-fallback
						className="flex shrink-0 justify-center pt-[var(--safe-area-top,env(safe-area-inset-top))]"
					>
						{headerStatus}
					</div>
				)
			) : null}
			<div className={cn("yonder-chrome relative flex min-h-0 w-full flex-1", phone && "flex-col")}>
				{!phone ? (
					<div
						inert={railBlocked}
						aria-hidden={railBlocked || undefined}
						className={desktopSettingsOpen && mode !== "wide" ? "invisible shrink-0" : "shrink-0"}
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
				<div ref={pane.panes} className={panesClass} data-chat-overlay={chatOverlay || undefined}>
					<div className={fillWorkspace ? "contents" : "relative flex min-w-0 flex-1"}>
						{list ? (
							<WorkspaceListPane
								blocked={meOpen || covering || sideCover}
								hidden={desktop && covering}
								folded={manualFolded}
								dragging={pane.dragging}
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
								{composerOnList && !composerOnSide ? dock : null}
							</WorkspaceListPane>
						) : null}
						<GesturePanel
							key={mainBotOpen ? "main-bot-tab" : "detail"}
							open={detailOpen || !list}
							inline={wide || mainBotOpen || (desktop && !list)}
							instantBack={phone}
							active={
								!meOpen &&
								(!sideCover || chatOverlay) &&
								(wide ? !listCollapsed && !fillWorkspace : detailOpen || !list)
							}
							layerKey="detail"
							recedeBackground={!desktop}
							onBack={onBack}
							label={backLabel}
							className={cn(
								(!desktop || Boolean(list)) && "z-10",
								(listCollapsed || fillWorkspace) && "hidden",
								!phone && workspaceCardInset,
							)}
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
								{!composerOnList && !composerOnSide ? dock : null}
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
						<DetailDock side={composerOnSide ? { ...side, composer: dock } : side} desktop={desktop} layout={layout} />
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
							mode={mode}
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

/** Measure the visible slot, including when a resize moves it between panels. */
function WorkspaceComposer({
	children,
	reading,
	onHeightChange,
}: {
	children: ReactNode;
	reading: boolean;
	onHeightChange: (height: number) => void;
}) {
	const ref = useChromeSize("--native-dock-height", true, onHeightChange);
	return (
		<div ref={ref} data-native-composer className="relative shrink-0 px-[var(--spacing-4)] pb-[var(--spacing-4)]">
			<div className={cn("mx-auto w-full", reading ? "max-w-[var(--width-reading)]" : "max-w-[var(--width-wide)]")}>
				{children}
			</div>
		</div>
	);
}
