import { cn } from "@yonder/ui-components";
import { useDismiss } from "../navigation/use-dismiss.ts";
import { workspaceCardInset } from "./frames.tsx";
import { PaneSplitter } from "./pane-splitter.tsx";
import { SIDE_PRIORITY, SideLayers, type SideStack } from "./side-layers.tsx";
import { DETAIL_MIN } from "./use-pane-layout.ts";
import type { ShellLayoutState } from "./use-shell-layout.tsx";

/** The same mounted detail occupies either the workspace or a resizable column. */
export function DetailDock({ side, desktop, layout }: { side: SideStack; desktop: boolean; layout: ShellLayoutState }) {
	const {
		mode,
		keepChatRail,
		inlineSide,
		splitSide,
		fillWorkspace,
		sideOpen,
		fullPage,
		composerInset,
		sideWidth,
		rightLimit,
		sideDragging,
		setSideWidth,
		setSideDragging,
		dismissSide,
	} = layout;
	useDismiss(desktop && sideOpen, dismissSide, SIDE_PRIORITY);
	return (
		<div
			data-detail-dock
			data-window-edge-end={sideOpen || undefined}
			inert={desktop && !sideOpen}
			aria-hidden={(desktop && !sideOpen) || undefined}
			className={cn(
				desktop ? (inlineSide ? "relative z-30 flex h-full shrink-0" : "absolute inset-0 z-40 flex") : "contents",
				desktop && !sideOpen && "invisible pointer-events-none",
				fillWorkspace && "min-w-0 flex-1",
				splitSide &&
					!sideDragging &&
					"motion-safe:transition-[width] motion-safe:duration-[var(--duration-base)] ease-[var(--ease-standard)]",
				"[&:has([role=menu])>[data-layout-splitter]]:pointer-events-none",
			)}
			style={splitSide ? { width: sideOpen ? sideWidth : 0 } : composerInset ? { bottom: composerInset } : undefined}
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
					className={desktop ? cn("flex shrink-0", !splitSide && "w-full", workspaceCardInset) : "contents"}
					style={splitSide ? { width: sideWidth } : undefined}
				>
					<SideLayers
						side={{ ...side, onCollapse: dismissSide }}
						mode={mode}
						keepRail={keepChatRail}
						desktop={desktop}
						layout={layout.keepChatComposer ? "chat" : fullPage ? "page" : "column"}
					/>
				</div>
			</div>
		</div>
	);
}
