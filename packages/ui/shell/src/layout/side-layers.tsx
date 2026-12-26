import { cn, IconButton } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, ChevronLeft, X } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { workspaceCardSurface } from "./frames.tsx";
import { PageLayers } from "./page-layers.tsx";
import { ShellProvider } from "./shell-context.tsx";
import { useOptionalSidePanel } from "./side-panel-context.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";
import { TopBar } from "./top-bar.tsx";
import { useChromeSize } from "./use-chrome-size.ts";

export interface SidePage {
	key: string;
	title: string;
	/** The tab and accessible name stay plain text; optional controls are siblings, never nested buttons. */
	heading?: { label: string; accessory: ReactNode };
	/** A 16px lucide icon that says what kind of thing the tab holds. */
	icon?: ReactNode;
	/**
	 * Present this page over the workspace instead of beside it, even where there is room. A page
	 * whose own breakpoints say "covering" (the recording panel between 40rem and 60rem) declares it;
	 * other pages leave it out and share the workspace when there is room.
	 */
	cover?: boolean;
	/** Replace the list and content with a single reader. */
	fillWorkspace?: boolean;
	/** The reader has a richer heading in its content. */
	ownHeading?: boolean;
	/** The adjacent workspace already names this resource. Only label it when switching tabs. */
	primaryTabLabel?: string;
	/** The workspace editor sits under this page while it is open. */
	useComposer?: boolean;
	/** A wider starting width for a page with dense controls. */
	preferredWidth?: number;
	/** Minimum width reserved for the adjacent workspace before covering it. */
	workspaceMin?: number;
	/** Override the desktop title bar for a detail panel. */
	desktopHeader?: "close-only" | "back-close" | "image" | "actions";
	content: ReactNode;
}

/** `undefined` outside a detail pane; inside, the slot element once it is mounted. */
const ActionsSlot = createContext<
	{ element: HTMLElement | null; title: HTMLElement | null; desktop: boolean } | undefined
>(undefined);

/**
 * Detail controls share the action row by default. Compact actions can opt into the desktop title
 * bar; on phones those controls stay inline at their call site.
 */
export function SidePageActions({
	children,
	className,
	placement = "row",
}: {
	children: ReactNode;
	className?: string;
	placement?: "row" | "title";
}) {
	const slot = useContext(ActionsSlot);
	if (placement === "title") {
		if (!slot?.desktop && !slot?.title) return children;
		return slot.title ? createPortal(children, slot.title) : null;
	}
	if (!slot) return <div className={className}>{children}</div>;
	return slot.element ? createPortal(children, slot.element) : null;
}

interface SideTab {
	hasParent?: boolean;
	key: string;
	pages: readonly SidePage[];
}

export interface SideStack {
	composer?: ReactNode;
	tabs: readonly SideTab[];
	active: string | null;
	expanded: boolean;
	onActivate: (key: string) => void;
	onMove: (key: string, over: string) => void;
	onBack: () => void;
	onClose: (key: string) => void;
	onCloseAll: () => void;
	onCollapse: () => void;
	labels: {
		pane: string;
		back: string;
		close: string;
		closeTab: (title: string) => string;
		closeAll: string;
		/** Names how many tabs 全部关闭 would close; falls back to `closeAll`. */
		closeAllCount?: (count: number) => string;
		collapse: string;
		expand: string;
		resize: string;
	};
}

/** Temporary dialogs remain above the single detail presented on a phone. */
export const SIDE_PRIORITY = 18;

type DesktopLayout = "column" | "page" | "chat";

export function SideLayers({
	side,
	mode,
	desktop,
	keepRail = false,
	layout = "column",
}: {
	side: SideStack;
	mode: LayoutMode;
	desktop: boolean;
	keepRail?: boolean;
	layout?: DesktopLayout;
}) {
	const active = side.tabs.find((tab) => tab.key === side.active);
	return desktop ? (
		<DesktopSide side={side} mode={mode} layout={layout} />
	) : (
		<PageLayers
			initial
			modal={!keepRail}
			role="dialog"
			activeKey="side"
			recedeBackground={!keepRail}
			onBack={side.onBack}
			priority={SIDE_PRIORITY}
			className="z-40"
			pages={
				side.expanded && active
					? active.pages.map((page, index) => ({
							key: page.key,
							title: page.title,
							content: (
								<>
									<SidePages page={page} mode={mode} onBack={side.onBack} backLabel={side.labels.back} />
									{index === active.pages.length - 1 ? side.composer : null}
								</>
							),
						}))
					: []
			}
		/>
	);
}

function DesktopSide({ side, mode, layout }: { side: SideStack; mode: LayoutMode; layout: DesktopLayout }) {
	const fullPage = layout !== "column";
	const activeTab = side.tabs.find((tab) => tab.key === side.active);
	const reading = activeTab?.pages[0]?.fillWorkspace;
	const headerStyle = activeTab?.pages.at(-1)?.desktopHeader;
	const actionHeader = headerStyle === "image" || headerStyle === "actions";
	const multiple = side.tabs.length > 1;
	const primary = useOptionalSidePanel()?.primaryResource;
	const root = activeTab?.pages[0];
	const sharedTitle = Boolean(
		root?.primaryTabLabel && root.key === primary && activeTab?.pages.length === 1 && !activeTab.hasParent,
	);
	const minimalHeader =
		(!multiple && sharedTitle) || actionHeader || headerStyle === "close-only" || headerStyle === "back-close";
	const backInHeader =
		(headerStyle === "back-close" && (activeTab?.pages.length ?? 0) > 1) ||
		(headerStyle === "actions" && activeTab?.hasParent);
	const id = useId();
	const strip = useRef<HTMLDivElement>(null);
	const [titleActions, setTitleActions] = useState<HTMLDivElement | null>(null);
	const [overflow, setOverflow] = useState(false);
	useEffect(() => {
		const list = strip.current;
		if (fullPage || minimalHeader || !list || !side.tabs.length) return;
		// The picker can use the strip's last pixels. A zero-width strip still overflows;
		// hiding the picker in that state would make both controls oscillate on resize.
		const update = () => setOverflow(side.tabs.length > 1 && list.scrollWidth > list.clientWidth);
		const resize = new ResizeObserver(update);
		resize.observe(list);
		update();
		return () => resize.disconnect();
	}, [side.tabs, minimalHeader, fullPage]);
	useEffect(() => {
		if (side.expanded && side.active) {
			document
				.getElementById(`${id}-tab-${encodeURIComponent(side.active)}`)
				?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
		}
	}, [id, side.active, side.expanded]);

	const closeAll =
		side.tabs.length > 1
			? (side.labels.closeAllCount?.(side.tabs.length) ?? side.labels.closeAll)
			: side.labels.closeAll;
	const tabId = (key: string) => `${id}-tab-${encodeURIComponent(key)}`;
	const panelId = (key: string) => `${id}-panel-${encodeURIComponent(key)}`;
	const activate = (key: string) => {
		side.onActivate(key);
		document.getElementById(tabId(key))?.focus({ preventScroll: true });
	};
	function keys(event: KeyboardEvent<HTMLButtonElement>, index: number, key: string) {
		const { length } = side.tabs;
		const next =
			event.key === "ArrowRight"
				? (index + 1) % length
				: event.key === "ArrowLeft"
					? (index + length - 1) % length
					: event.key === "Home"
						? 0
						: event.key === "End"
							? length - 1
							: -1;
		if (event.key === "Delete") {
			event.preventDefault();
			side.onClose(key);
		} else if (next >= 0) {
			event.preventDefault();
			const target = side.tabs[next];
			if (target) activate(target.key);
		}
	}
	return (
		<aside
			aria-label={side.labels.pane}
			data-detail-pane
			className={cn("flex h-full min-h-0 min-w-0 flex-1 flex-col", layout !== "chat" && workspaceCardSurface)}
		>
			{fullPage ? null : minimalHeader ? (
				<header
					data-shell-topbar
					data-tauri-drag-region
					className={cn(
						"glass-actions flex h-[var(--titlebar-height)] shrink-0 items-center gap-[var(--spacing-1)] pe-[var(--topbar-padding-end,var(--spacing-3))]",
						backInHeader || actionHeader ? "justify-between ps-[var(--spacing-3)]" : "justify-end",
					)}
				>
					{backInHeader ? (
						<IconButton aria-label={side.labels.back} size="sm" onClick={side.onBack}>
							<ChevronLeft size={ICON_SIZE.lg} aria-hidden="true" />
						</IconButton>
					) : null}
					{actionHeader ? <div ref={setTitleActions} data-side-title-actions className="flex min-w-0 flex-1" /> : null}
					<SidebarToggleButton side="right" label={side.labels.collapse} expanded onClick={side.onCollapse} />
					<IconButton
						aria-label={side.labels.close}
						title={actionHeader ? side.labels.close : closeAll}
						size="sm"
						onClick={() => {
							if (actionHeader && side.active) side.onClose(side.active);
							else side.onCloseAll();
						}}
					>
						<X size={ICON_SIZE.md} aria-hidden="true" />
					</IconButton>
				</header>
			) : (
				<header
					data-shell-topbar
					data-tauri-drag-region
					className={cn(
						"glass-actions flex h-[var(--titlebar-height)] shrink-0 items-center gap-[var(--spacing-1)] ps-[var(--spacing-2)] pe-[var(--topbar-padding-end,var(--spacing-3))]",
						"border-b border-[var(--color-border-subtle)]",
					)}
				>
					<div
						ref={strip}
						role="tablist"
						aria-label={side.labels.pane}
						className={cn("flex min-w-0 gap-[var(--spacing-1)] overflow-x-auto [scrollbar-width:none]")}
					>
						{side.tabs.map((tab, index) => {
							const page = tab.pages[0];
							const title = page?.title ?? "";
							const shortLabel = page && page.key === primary ? page.primaryTabLabel : undefined;
							const icon = tab.pages[0]?.icon;
							const selected = tab.key === side.active;
							return (
								<div
									key={tab.key}
									role="presentation"
									className={cn(
										"group flex shrink items-center",
										"min-w-[calc(var(--spacing-12)*2)] rounded-[var(--radius-control-sm)]",
										multiple && selected ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]",
									)}
								>
									<button
										id={tabId(tab.key)}
										type="button"
										role="tab"
										aria-label={shortLabel || page?.heading ? title : undefined}
										aria-controls={panelId(tab.key)}
										aria-selected={selected}
										tabIndex={selected ? 0 : -1}
										title={title}
										draggable={multiple}
										onDragStart={(event) => event.dataTransfer.setData("application/x-yonder-detail-tab", tab.key)}
										onDragOver={(event) => {
											if (event.dataTransfer.types.includes("application/x-yonder-detail-tab")) event.preventDefault();
										}}
										onDrop={(event) => {
											const moved = event.dataTransfer.getData("application/x-yonder-detail-tab");
											if (!moved) return;
											event.preventDefault();
											side.onMove(moved, tab.key);
										}}
										onClick={() => side.onActivate(tab.key)}
										onKeyDown={(event) => keys(event, index, tab.key)}
										className={cn(
											"flex min-h-[var(--control-sm)] min-w-0 flex-1 max-w-[calc(var(--side-panel-width)/2)] items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] ps-[var(--spacing-2)] text-caption",
											selected
												? "font-medium text-[var(--color-text-primary)]"
												: "text-[var(--color-text-secondary)] group-hover:text-[var(--color-text-primary)]",
											selected ? "pe-[var(--spacing-1)]" : "pe-[var(--spacing-2)]",
										)}
									>
										{icon ? <span className="shrink-0 text-[var(--color-text-tertiary)]">{icon}</span> : null}
										<span className="truncate">{shortLabel ?? page?.heading?.label ?? title}</span>
									</button>
									{selected && tab.pages[0]?.heading ? (
										<span className="inline-flex max-w-[45%] min-w-0">{tab.pages[0].heading.accessory}</span>
									) : null}
									{multiple ? (
										<button
											type="button"
											tabIndex={selected ? 0 : -1}
											aria-label={side.labels.closeTab(title)}
											title={side.labels.closeTab(title)}
											onClick={() => side.onClose(tab.key)}
											className={cn(
												"me-[var(--spacing-1)] grid size-[var(--spacing-6)] shrink-0 place-items-center rounded-[var(--radius-control-sm)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-active)]",
												!selected && "invisible group-hover:visible group-focus-within:visible",
											)}
										>
											<X size={ICON_SIZE.sm} aria-hidden="true" />
										</button>
									) : null}
								</div>
							);
						})}
					</div>
					{overflow ? (
						<label
							data-focus-frame
							className="relative grid size-[var(--control-sm)] shrink-0 place-items-center rounded-[var(--radius-control-sm)]"
						>
							<ChevronDown size={ICON_SIZE.sm} aria-hidden="true" />
							<select
								data-focus-proxy
								aria-label={side.labels.pane}
								value={side.active ?? ""}
								onChange={(event) => activate(event.currentTarget.value)}
								className="absolute inset-0 size-full cursor-pointer opacity-0"
							>
								{side.tabs.map((tab) => (
									<option key={tab.key} value={tab.key}>
										{tab.pages[0]?.title}
									</option>
								))}
							</select>
						</label>
					) : null}
					<div data-tauri-drag-region className="min-h-full min-w-0 flex-1 self-stretch" />
					<div
						ref={setTitleActions}
						data-side-title-actions
						className="flex shrink-0 items-center gap-[var(--spacing-1)] empty:hidden"
					/>
					<div className="flex shrink-0 items-center gap-[var(--spacing-1)]">
						<SidebarToggleButton side="right" label={side.labels.collapse} expanded onClick={side.onCollapse} />
						<IconButton aria-label={side.labels.closeAll} title={closeAll} size="sm" onClick={side.onCloseAll}>
							<X size={ICON_SIZE.md} aria-hidden="true" />
						</IconButton>
					</div>
				</header>
			)}
			{side.tabs.map((tab) => (
				<div
					key={tab.key}
					id={panelId(tab.key)}
					{...(fullPage || minimalHeader ? {} : { role: "tabpanel", "aria-labelledby": tabId(tab.key) })}
					data-detail-tab-panel
					hidden={tab.key !== side.active}
					className={cn(
						"min-h-0 flex-1",
						reading && "mx-auto w-full max-w-[calc(var(--width-reading)+2*var(--spacing-4))]",
						tab.key === side.active && "flex flex-col",
					)}
				>
					<SidePages
						tab={tab}
						fullPage={fullPage}
						mode={mode}
						onBack={side.onBack}
						backLabel={side.labels.back}
						titleActions={tab.key === side.active ? titleActions : null}
					/>
				</div>
			))}
			{side.composer}
		</aside>
	);
}

function SidePages({
	fullPage = false,
	tab,
	page,
	mode,
	onBack,
	backLabel,
	titleActions = null,
}: {
	fullPage?: boolean;
	tab?: SideTab;
	page?: SidePage;
	mode: LayoutMode;
	onBack: () => void;
	backLabel: string;
	titleActions?: HTMLElement | null;
}) {
	const active = page ?? tab?.pages.at(-1);
	const reading = active?.fillWorkspace;
	const [tools, setTools] = useState<HTMLDivElement | null>(null);
	const showBack =
		!tab ||
		fullPage ||
		((tab.hasParent || tab.pages.length > 1) &&
			active?.desktopHeader !== "back-close" &&
			active?.desktopHeader !== "actions");
	const header = useChromeSize("--frame-header-height", showBack);
	return (
		<div data-shell-frame className="relative flex min-h-0 flex-1 flex-col">
			{showBack ? (
				<div ref={header} data-frame-header className="shrink-0">
					<TopBar
						left={
							<IconButton aria-label={backLabel} size="sm" onClick={onBack}>
								<ChevronLeft size={ICON_SIZE.lg} aria-hidden="true" />
							</IconButton>
						}
						center={
							reading ? undefined : active?.heading ? (
								<>
									<span className="truncate">{active.heading.label}</span>
									<span className="ms-[var(--spacing-2)] inline-flex min-w-0 max-w-[45%]">
										{active.heading.accessory}
									</span>
								</>
							) : (
								active?.title
							)
						}
						right={<div className="flex items-center gap-[var(--spacing-1)]" ref={setTools} />}
						titleAlign="start"
						phone={!tab}
					/>
				</div>
			) : null}
			{page ? (
				<SidePageFrame page={page} active mode={mode} desktop={false} titleActions={tools} />
			) : (
				tab?.pages.map((page) => (
					<SidePageFrame
						key={page.key}
						page={page}
						active={page === active}
						mode={mode}
						desktop
						titleActions={page === active ? (tools ?? titleActions) : null}
					/>
				))
			)}
		</div>
	);
}

function SidePageFrame({
	page,
	active,
	mode,
	desktop,
	titleActions,
}: {
	page: SidePage;
	active: boolean;
	mode: LayoutMode;
	desktop: boolean;
	titleActions: HTMLElement | null;
}) {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const taskIcon = /^(?:goal|schedule|status-goal|status-schedule|status-item):/u.test(page.key) ? page.icon : null;
	return (
		<div hidden={!active} className="flex min-h-0 flex-1 flex-col">
			<div
				ref={setElement}
				data-side-actions
				className="flex shrink-0 flex-wrap items-center justify-end gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)] empty:hidden"
			/>
			<section
				data-frame-scroll
				aria-label={page.title}
				className="scroll-focus min-h-0 flex-1 touch-pan-y touch-pinch-zoom overflow-y-auto overscroll-contain"
			>
				{page.fillWorkspace && !page.ownHeading ? (
					<h1
						className={cn(
							"px-[var(--spacing-4)] pt-[var(--spacing-4)] text-h1 font-semibold wrap-anywhere",
							Boolean(taskIcon) && "flex items-start gap-[var(--spacing-2)]",
						)}
					>
						{taskIcon ? (
							<span aria-hidden className="flex h-[1lh] shrink-0 items-center [&_img]:size-[1em]">
								{taskIcon}
							</span>
						) : null}
						{page.title}
					</h1>
				) : null}
				<ActionsSlot value={{ element, title: titleActions, desktop }}>
					<ShellProvider value={{ mode, desktop, left: null, meOpen: false }}>{page.content}</ShellProvider>
				</ActionsSlot>
			</section>
		</div>
	);
}
