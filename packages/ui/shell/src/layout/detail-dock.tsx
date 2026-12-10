import { cn } from "@yonder/ui-components";
import { useLayoutEffect, useRef } from "react";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { workspaceCardInset } from "./frames.tsx";
import { PaneSplitter } from "./pane-splitter.tsx";
import { SideLayers, type SideStack } from "./side-layers.tsx";
import { DETAIL_MIN } from "./use-pane-layout.ts";

/** A detail takes layout space only when docked and open. */
export function DetailDock({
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
	onCollapse,
}: {
	side: SideStack;
	mode: LayoutMode;
	desktop: boolean;
	singleChat: boolean;
	keepChatRail: boolean;
	inlineSide: boolean;
	splitSide: boolean;
	fillWorkspace: boolean;
	sideOpen: boolean;
	floating: boolean;
	sideWidth: number;
	rightLimit: number;
	sideDragging: boolean;
	setSideWidth: (width: number | undefined) => void;
	setSideDragging: (dragging: boolean) => void;
	onCollapse: () => void;
}) {
	const dialog = useRef<HTMLDivElement>(null);
	const chatFloating = desktop && floating && side.externalToggle;
	const modal = desktop && floating && sideOpen && !chatFloating;
	useLayoutEffect(() => {
		if (modal) dialog.current?.focus({ preventScroll: true });
	}, [modal]);
	return (
		<div
			data-detail-dock
			ref={dialog}
			data-detail-floating={modal || undefined}
			{...(modal
				? {
						role: "dialog",
						"aria-label": side.tabs.find(({ key }) => key === side.active)?.pages.at(-1)?.title ?? side.labels.pane,
						"aria-modal": true,
						tabIndex: -1,
					}
				: {})}
			onKeyDown={
				modal || (desktop && side.externalToggle)
					? (event) => {
							if (event.key !== "Escape" || event.defaultPrevented) return;
							event.stopPropagation();
							event.preventDefault();
							if (side.externalToggle) onCollapse();
							else side.onCloseAll();
						}
					: undefined
			}
			inert={desktop && !sideOpen}
			aria-hidden={(desktop && !sideOpen) || undefined}
			className={cn(
				desktop
					? inlineSide
						? "relative z-30 flex h-full shrink-0"
						: floating
							? "absolute inset-y-0 end-0 z-40 flex w-full max-w-[var(--side-panel-width)] outline-none"
							: "absolute inset-0 z-40 flex"
					: "contents",
				chatFloating && "inset-bs-[calc(var(--titlebar-height)+var(--spacing-3))]",
				desktop && !sideOpen && !inlineSide && "hidden",
				fillWorkspace && "min-w-0 flex-1",
				splitSide && !sideDragging && "motion-safe:transition-[width] duration-[var(--duration-fast)]",
				"[&:has([role=menu])>[data-layout-splitter]]:pointer-events-none",
			)}
			style={splitSide ? { width: sideOpen ? sideWidth : 0 } : undefined}
		>
			{splitSide && sideOpen ? (
				<PaneSplitter
					width={sideWidth}
					min={DETAIL_MIN}
					max={rightLimit}
					edge="start"
					onResize={setSideWidth}
					onDragChange={setSideDragging}
					onReset={() => setSideWidth(undefined)}
					label={side.labels.resize}
				/>
			) : null}
			<div className={desktop ? cn("flex min-w-0 flex-1", !modal && "overflow-hidden") : "contents"}>
				<div
					className={
						desktop
							? cn(
									"flex shrink-0",
									!splitSide && "w-full",
									(modal || chatFloating) && "[&>[data-detail-pane]]:shadow-[var(--shadow-md)]",
									workspaceCardInset,
								)
							: "contents"
					}
					style={splitSide ? { width: sideWidth } : undefined}
				>
					<SideLayers
						side={{
							...side,
							expanded: sideOpen,
							onCollapse,
						}}
						mode={mode}
						keepRail={keepChatRail}
						desktop={desktop && !singleChat && !keepChatRail}
					/>
				</div>
			</div>
		</div>
	);
}
