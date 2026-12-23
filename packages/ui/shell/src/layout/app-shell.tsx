import { cn } from "@yonder/ui-components";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import { DetailDock } from "./detail-dock.tsx";
import { FloatingLayerHost, FloatingLayerProvider, FloatingLayerSlot } from "./floating-layer.tsx";
import { workspaceCardInset, workspaceCardSurface } from "./frames.tsx";
import { MeLayers } from "./me-layers.tsx";
import { MobileDock } from "./mobile-dock.tsx";
import { Rail } from "./rail.tsx";
import { ShellProvider } from "./shell-context.tsx";
import type { AppShellProps } from "./shell-types.ts";
import { useChromeSize } from "./use-chrome-size.ts";
import { useShellLayout } from "./use-shell-layout.tsx";
import { WorkViewsHost } from "./work-views.tsx";
import { WorkspaceListPane } from "./workspace-list-pane.tsx";

export type { AppShellProps, MeStack, ShellTab } from "./shell-types.ts";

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
		meLabel,
		settingsLabel,
		updateAction,
		inviteAction,
		meOpen,
		me,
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

	const mobileDock = {
		composer,
		onHeightChange: layout.setDockHeight,
		current: tab.current,
		onSelect: tab.onSelect,
		labels: tab.labels,
		ariaLabel: tab.ariaLabel,
		botTab: tab.mobileBot,
		unread: tab.unread,
	};
	const dock = layout.phone ? (
		layout.composerOnSide && composer ? (
			<MobileDock {...mobileDock} showTabs={false} />
		) : null
	) : composer ? (
		<WorkspaceComposer onHeightChange={layout.setDockHeight} reading={readingChat || layout.fillWorkspace}>
			{layout.resumeInChat ? <div className="flex justify-end pb-[var(--spacing-2)]">{layout.resumeInChat}</div> : null}
			{composer}
		</WorkspaceComposer>
	) : null;
	const panesClass = cn("flex min-h-0 min-w-0 flex-1", (layout.fillWorkspace || layout.keepChatRail) && "relative");

	return (
		<div
			ref={container}
			data-layout-mode={layout.mode}
			data-window-layout={layout.mode}
			data-keyboard={layout.keyboard || undefined}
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
			<div className={cn("yonder-chrome relative flex min-h-0 w-full flex-1", layout.phone && "flex-col")}>
				{!layout.phone ? (
					<div
						inert={layout.railBlocked}
						aria-hidden={layout.railBlocked || undefined}
						className={layout.desktopSettingsOpen && layout.mode !== "wide" ? "invisible shrink-0" : "shrink-0"}
					>
						<Rail
							current={tab.current}
							onSelect={tab.onSelect}
							labels={tab.labels}
							ariaLabel={tab.ariaLabel}
							unread={tab.unread}
							onOpenMe={(event) => {
								if (desktop) layout.meTrigger.current = event.currentTarget;
								layout.toggleMe();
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
				<div ref={layout.pane.panes} className={panesClass}>
					<div className={layout.fillWorkspace ? "contents" : "relative flex min-w-0 flex-1"}>
						{list ? (
							<WorkspaceListPane
								blocked={meOpen || layout.covering || layout.sideCover}
								hidden={layout.fillWorkspace || (desktop && layout.covering)}
								folded={layout.manualFolded}
								dragging={layout.pane.dragging}
								mobileRoot={layout.rootDock && !layout.mainBotOpen}
								wide={layout.wide && desktop}
								fillWidth={!layout.wide || layout.listCollapsed}
								width={layout.listWidth}
								limit={layout.listLimit}
								available={layout.pane.available}
								fold={layout.canFold ? layout.foldWorkspaceList : undefined}
								onResize={layout.pane.resize}
								onDragChange={layout.pane.setDragging}
								resizeLabel={labels.resizeList}
							>
								<ShellProvider value={layout.listChrome}>{list}</ShellProvider>
								{layout.composerOnList && !layout.composerOnSide ? dock : null}
							</WorkspaceListPane>
						) : null}
						<GesturePanel
							// A root must never be retained as the exiting detail above another tab's list.
							key={layout.contentRoot ? "tab-root" : "detail"}
							open={detailOpen || !list}
							inline={layout.wide || layout.contentRoot}
							active={
								!meOpen &&
								!layout.fillWorkspace &&
								(!layout.sideCover || layout.keepChatComposer) &&
								(layout.wide ? !layout.listCollapsed : detailOpen || !list)
							}
							layerKey="detail"
							recedeBackground={!desktop}
							onBack={onBack}
							label={layout.contentRoot ? tab.labels[tab.current] : backLabel}
							className={cn(
								(!desktop || Boolean(list)) && "z-10",
								(layout.listCollapsed || layout.fillWorkspace) && "hidden",
								!layout.phone && workspaceCardInset,
							)}
						>
							<main
								data-work-views-area="content"
								data-window-edge-end={!(layout.inlineSide && layout.sideOpen) || undefined}
								data-mobile-root-surface={(layout.rootDock && layout.mainBotOpen) || undefined}
								className={cn(
									"relative flex min-h-0 flex-1 flex-col",
									layout.phone ? "bg-[var(--color-bg-base)]" : workspaceCardSurface,
								)}
							>
								<ShellProvider value={layout.contentChrome}>{content}</ShellProvider>
								{!layout.composerOnList && !layout.composerOnSide ? dock : null}
								{layout.phone && !layout.composerOnSide && !layout.mainBotOpen && !meOpen && (detailOpen || !list) ? (
									<MobileDock {...mobileDock} showTabs={false} />
								) : null}
							</main>
						</GesturePanel>
						{layout.pane.dragging && layout.wide ? (
							<div
								aria-hidden="true"
								data-pane-drag-shield
								className="absolute inset-0 z-30 cursor-col-resize bg-transparent"
							/>
						) : null}
						<FloatingLayerHost
							inHeader={layout.statusInHeader}
							startInset={layout.statusStartInset}
							bottom={layout.floatingBottom}
							containerRef={layout.floatingLayer}
						/>
					</div>
					{side ? (
						<DetailDock
							side={layout.composerOnSide ? { ...side, composer: dock } : side}
							desktop={desktop}
							layout={layout}
						/>
					) : null}
				</div>
				{layout.rootDock && !layout.composerOnSide ? (
					<MobileDock
						{...mobileDock}
						root
						inert={layout.sideCover}
						showTabs={!layout.sideCover && !layout.keyboard && !composerAttachmentOpen}
					/>
				) : null}
				<AnimatePresence>
					{meOpen && me ? (
						<MeLayers
							key="me"
							me={me}
							listLabels={labels}
							mode={layout.mode}
							desktop={desktop}
							titlebarInset={titlebarInset}
							statusVisible={Boolean(status)}
							onBack={onBack}
							backButton={layout.backButton}
							label={meLabel}
							scrollPositions={layout.scrollPositions}
							covered={layout.sideCover}
							sideWidth={layout.inlineSide && layout.sideOpen ? layout.sideWidth : 0}
							detailAction={meOpen ? layout.revealSide : null}
						/>
					) : null}
				</AnimatePresence>
			</div>
			{workViews ? (
				<WorkViewsHost
					phone={layout.phone}
					blocked={meOpen || layout.sideCover || layout.pane.dragging || layout.sideDragging}
				>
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
