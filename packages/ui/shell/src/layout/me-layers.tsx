import { cn, IconButton } from "@yonder/ui-components";
import { X } from "lucide-react";
import { useIsPresent } from "motion/react";
import { type ReactNode, useState } from "react";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import { useDismiss } from "../navigation/use-dismiss.ts";
import { OverlayBackdrop } from "../overlay/overlay-backdrop.tsx";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { workspaceCardInset, workspaceCardSurface } from "./frames.tsx";
import { PageLayers } from "./page-layers.tsx";
import { ShellProvider } from "./shell-context.tsx";
import type { MeStack } from "./shell-types.ts";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";

export function MeLayers({
	me,
	listLabels,
	mode,
	desktop,
	titlebarInset,
	statusVisible,
	onBack,
	backButton,
	label,
	scrollPositions,
	covered,
	sideWidth,
	detailAction,
}: {
	me: MeStack;
	listLabels: { showList: string; hideList: string };
	mode: LayoutMode;
	desktop: boolean;
	titlebarInset: boolean;
	statusVisible: boolean;
	onBack: () => void;
	backButton: ReactNode;
	label: string;
	scrollPositions: React.RefObject<Record<string, number>>;
	covered: boolean;
	sideWidth: number;
	detailAction: ReactNode;
}) {
	const wide = mode === "wide";
	const floating = desktop && wide;
	const docked = floating && sideWidth > 0;
	// Compact desktops share phone controls, but only a phone uses the sliding stack.
	const phone = !desktop && mode === "mobile";
	const settingsMode = desktop && !wide ? "mobile" : mode;
	const hasPage = me.pages.length > 0;
	const [listFolded, setListFolded] = useState(false);
	const canFoldList = floating && hasPage;
	const showList = !canFoldList || !listFolded;
	const present = useIsPresent();
	useDismiss(!me.standaloneLabel && floating && present && !covered && !sideWidth, me.onClose, 10);
	if (me.standaloneLabel) {
		return (
			<div className="absolute inset-0 z-20" inert={!present || covered}>
				{wide ? <OverlayBackdrop onClose={me.onClose} /> : null}
				<GesturePanel
					open
					active={!covered && present}
					layerKey="standalone"
					onBack={onBack}
					label={me.standaloneLabel}
					modal
					role="dialog"
					priority={10}
					className={cn(
						"z-10 [--topbar-padding-end:calc(var(--spacing-3)+var(--window-controls-end,0px))]",
						wide && "ms-auto w-[var(--side-panel-width)] shadow-[var(--shadow-lg)]",
						desktop &&
							!wide &&
							titlebarInset &&
							"[--topbar-padding-start:max(92px,calc(var(--spacing-3)+var(--rail-width)))]",
					)}
				>
					<PageLayers
						transition="hierarchy"
						onBack={onBack}
						priority={11}
						pages={me.pages.map((page, index) => ({
							key: page.key,
							base: index === 0,
							title: me.standaloneLabel ?? label,
							content: (
								<ShellProvider value={{ mode: "mobile", desktop, left: backButton, meOpen: true }}>
									{page.content}
								</ShellProvider>
							),
						}))}
					/>
				</GesturePanel>
			</div>
		);
	}
	const closeButton = (
		<IconButton aria-label={me.closeLabel} size="sm" className="rounded-[var(--radius-full)]" onClick={me.onClose}>
			<X className="size-[var(--icon-md)]" aria-hidden />
		</IconButton>
	);
	const panel = (
		<GesturePanel
			open
			inline={floating}
			stationary={!phone}
			active={!covered && (!desktop || present)}
			side="left"
			layerKey="me"
			onBack={me.onClose}
			label={label}
			modal={!sideWidth && (mode === "mobile" || (desktop && !statusVisible))}
			role={!sideWidth && (desktop || mode === "mobile") ? "dialog" : "region"}
			priority={10}
			className={cn(
				docked
					? "z-10 h-full w-full"
					: floating
						? "z-10 h-full max-h-[var(--settings-window-height)] w-full max-w-[var(--settings-window-width)] overflow-hidden rounded-[var(--radius-panel)] bg-[var(--color-bg-base)] shadow-[var(--shadow-lg)] motion-safe:animate-pop-in"
						: "z-20",
				!desktop && mode !== "mobile" && "start-[var(--rail-width)]",
				// Native traffic lights don't shrink with the WebView UI scale. Keep a physical inset
				// on this shared compact settings header rather than moving each page individually.
				desktop &&
					!wide &&
					titlebarInset &&
					"[--topbar-padding-start:max(92px,calc(var(--spacing-3)+var(--rail-width)))]",
				// A compact window is filled edge to edge, so its top-right corner is the caption controls'.
				!wide && "[--topbar-padding-end:calc(var(--spacing-3)+var(--window-controls-end,0px))]",
			)}
		>
			<div
				className={cn(
					"relative flex min-h-0 flex-1",
					floating && "gap-[var(--spacing-2)]",
					floating && !docked && cn("yonder-chrome", workspaceCardInset),
				)}
			>
				<div
					inert={!wide && hasPage}
					aria-hidden={(!wide && hasPage) || undefined}
					data-surface="chrome"
					data-settings-sidebar
					hidden={!showList}
					className={cn(
						"yonder-chrome min-h-0 shrink-0 flex-col",
						showList ? "flex" : "hidden",
						docked
							? "w-[min(var(--list-pane-default,320px),40%)]"
							: wide
								? "w-[var(--list-pane-default,320px)]"
								: "w-full",
					)}
				>
					<ShellProvider
						value={{
							mode: settingsMode,
							desktop,
							// The phone's 「我」 enters from the left, so it leaves to the left: one round close at the
							// trailing edge and nothing at the leading one. On desktop, the sidebar owns only its
							// fold toggle while the window close sits at the top-right corner.
							left: canFoldList ? (
								<SidebarToggleButton
									side="left"
									label={listLabels.hideList}
									expanded
									onClick={() => setListFolded(true)}
								/>
							) : null,
							right: settingsMode === "mobile" || (floating && !hasPage) ? closeButton : undefined,
							meOpen: true,
							scroll: { key: "me", positions: scrollPositions },
						}}
					>
						{me.list}
					</ShellProvider>
				</div>
				<div
					data-me-content-card={floating || undefined}
					className={cn(
						"min-h-0 min-w-0 flex-1",
						wide ? "relative" : "absolute inset-0",
						floating && workspaceCardSurface,
						!hasPage && "pointer-events-none",
					)}
				>
					<PageLayers
						transition={phone ? "hierarchy" : "instant"}
						active={!covered}
						onBack={onBack}
						priority={11}
						pages={me.pages.map((page, index) => {
							const showBack = !(wide && index === 0);
							const showExpandList = !showList;
							return {
								key: page.key,
								title: label,
								content: (
									<ShellProvider
										value={{
											mode: settingsMode,
											desktop,
											left:
												showBack && showExpandList ? (
													<div className="flex items-center gap-[var(--spacing-1)]">
														<SidebarToggleButton
															side="left"
															label={listLabels.showList}
															expanded={false}
															onClick={() => setListFolded(false)}
														/>
														{backButton}
													</div>
												) : showExpandList ? (
													<SidebarToggleButton
														side="left"
														label={listLabels.showList}
														expanded={false}
														onClick={() => setListFolded(false)}
													/>
												) : showBack ? (
													backButton
												) : null,
											right: floating ? closeButton : undefined,
											detailAction: index === me.pages.length - 1 ? detailAction : null,
											meOpen: true,
										}}
									>
										{page.content}
									</ShellProvider>
								),
							};
						})}
					/>
				</div>
			</div>
		</GesturePanel>
	);
	return (
		<div
			data-me-layers
			data-me-docked={docked || undefined}
			inert={!present || covered}
			style={docked ? { insetInlineStart: "var(--rail-width)", insetInlineEnd: sideWidth } : undefined}
			className={cn(
				docked
					? cn("yonder-chrome absolute inset-0 z-20 flex", workspaceCardInset)
					: floating
						? "absolute inset-0 z-20 grid place-items-center px-[max(var(--spacing-4),5vw)]"
						: "contents",
				floating &&
					!docked &&
					(titlebarInset ? "py-[max(var(--titlebar-height),5dvh)]" : "py-[max(var(--spacing-6),5dvh)]"),
			)}
		>
			{floating && !docked ? <OverlayBackdrop onClose={me.onClose} /> : null}
			{panel}
		</div>
	);
}
