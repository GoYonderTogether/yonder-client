import { cn } from "@yonder/ui-components";
import { useLayoutEffect, useRef } from "react";
import { useDismiss } from "../navigation/use-dismiss.ts";
import { workspaceCardInset } from "./frames.tsx";
import { PaneSplitter } from "./pane-splitter.tsx";
import { SIDE_PRIORITY, SideLayers, type SideStack } from "./side-layers.tsx";
import { DETAIL_MIN } from "./use-pane-layout.ts";
import type { ShellLayoutState } from "./use-shell-layout.tsx";

/** A detail takes layout space only when docked and open. */
export function DetailDock({ side, desktop, layout }: { side: SideStack; desktop: boolean; layout: ShellLayoutState }) {
	const {
		mode,
		keepChatRail,
		chatOverlay,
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
		collapseSide: onCollapse,
	} = layout;
	const dialog = useRef<HTMLDivElement>(null);
	const modal = desktop && floating && sideOpen && !chatOverlay;
	useDismiss(desktop && sideOpen, onCollapse, SIDE_PRIORITY);
	useLayoutEffect(() => {
		if (modal && !dialog.current?.contains(document.activeElement)) dialog.current?.focus({ preventScroll: true });
	}, [modal]);
	return (
		<>
			{floating && sideOpen ? (
				<button
					type="button"
					aria-label={side.labels.collapse}
					aria-hidden="true"
					tabIndex={-1}
					data-detail-backdrop
					className="absolute inset-[var(--spacing-2)] z-30 cursor-default rounded-[var(--radius-card)] bg-[var(--color-bg-overlay)]/15 backdrop-blur-[var(--spacing-1)]"
					onClick={onCollapse}
				/>
			) : null}
			<div
				data-detail-dock
				ref={dialog}
				data-detail-floating={(floating && sideOpen) || undefined}
				{...(modal
					? {
							role: "dialog",
							"aria-label": side.tabs.find(({ key }) => key === side.active)?.pages.at(-1)?.title ?? side.labels.pane,
							"aria-modal": true,
							tabIndex: -1,
						}
					: {})}
				inert={desktop && !sideOpen}
				aria-hidden={(desktop && !sideOpen) || undefined}
				className={cn(
					desktop
						? inlineSide
							? "relative z-30 flex h-full shrink-0"
							: floating
								? "absolute inset-0 z-40 mx-auto flex w-[calc(100%_-_var(--spacing-8))] max-w-[var(--width-reading)] outline-none"
								: "absolute inset-0 z-40 flex"
						: "contents",

					desktop && !sideOpen && "invisible pointer-events-none",
					floating && !sideOpen && "translate-y-[var(--spacing-2)] opacity-0",
					fillWorkspace && "min-w-0 flex-1",
					// The opening tap must be able to focus the editor before the first animation frame.
					desktop &&
						!sideDragging &&
						cn(
							"motion-safe:duration-[var(--duration-base)] ease-[var(--ease-standard)]",
							sideOpen
								? "motion-safe:transition-[width,translate,opacity]"
								: "motion-safe:transition-[width,translate,opacity,visibility]",
						),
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
				<div className={desktop ? cn("flex min-w-0 flex-1", !floating && "overflow-hidden") : "contents"}>
					<div
						className={
							desktop
								? cn(
										"flex shrink-0",
										!splitSide && "w-full",
										floating && "[&>[data-detail-pane]]:shadow-[var(--shadow-lg)]",
										workspaceCardInset,
									)
								: "contents"
						}
						style={splitSide ? { width: sideWidth } : undefined}
					>
						<SideLayers side={{ ...side, onCollapse }} mode={mode} keepRail={keepChatRail} desktop={desktop} />
					</div>
				</div>
			</div>
		</>
	);
}
