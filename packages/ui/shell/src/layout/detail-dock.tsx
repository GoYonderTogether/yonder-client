import { cn } from "@yonder/ui-components";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { workspaceCardInset } from "./frames.tsx";
import { PaneSplitter } from "./pane-splitter.tsx";
import { SideLayers, type SideStack } from "./side-layers.tsx";
import { DETAIL_MIN } from "./use-pane-layout.ts";

/** The closed dock can keep its slot without showing an inert detail surface. */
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
	reserveSide,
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
	reserveSide: boolean;
	sideWidth: number;
	rightLimit: number;
	sideDragging: boolean;
	setSideWidth: (width: number | undefined) => void;
	setSideDragging: (dragging: boolean) => void;
	onCollapse: () => void;
}) {
	return (
		<div
			data-detail-dock
			data-detail-reserved={reserveSide || undefined}
			inert={desktop && !sideOpen}
			aria-hidden={(desktop && !sideOpen) || undefined}
			className={cn(
				desktop ? (inlineSide ? "relative z-30 flex h-full shrink-0" : "absolute inset-0 z-40 flex") : "contents",
				desktop && !sideOpen && !inlineSide && "hidden",
				fillWorkspace && "min-w-0 flex-1",
				splitSide && !sideDragging && "motion-safe:transition-[width] duration-[var(--duration-fast)]",
				"[&:has([role=menu])>[data-layout-splitter]]:pointer-events-none",
			)}
			style={splitSide ? { width: sideOpen || reserveSide ? sideWidth : 0 } : undefined}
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
			<div className={desktop ? "flex min-w-0 flex-1 overflow-hidden" : "contents"}>
				<div
					className={
						desktop
							? cn("flex shrink-0", !splitSide && "w-full", reserveSide && !sideOpen && "invisible", workspaceCardInset)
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
