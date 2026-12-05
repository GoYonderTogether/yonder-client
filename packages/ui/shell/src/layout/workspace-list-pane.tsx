import { cn } from "@yonder/ui-components";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { LIST_PANE_COLLAPSE_AT, LIST_PANE_MIN } from "../responsive/layout-mode.ts";
import { PaneSplitter } from "./pane-splitter.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";

export function WorkspaceListPane({
	children,
	blocked,
	hidden,
	mobileRoot,
	wide,
	fillWidth,
	width,
	limit,
	available,
	fold,
	onResize,
	onDragChange,
	resizeLabel,
}: {
	children: ReactNode;
	blocked: boolean;
	hidden: boolean;
	mobileRoot: boolean;
	wide: boolean;
	fillWidth: boolean;
	width: number;
	limit: number;
	available: number;
	fold: (() => void) | undefined;
	onResize: (width: number) => void;
	onDragChange: (dragging: boolean) => void;
	resizeLabel: string;
}) {
	return (
		<aside
			inert={blocked}
			aria-hidden={blocked || undefined}
			data-surface="chrome"
			data-work-views-area="list"
			data-mobile-root-surface={mobileRoot || undefined}
			className={cn("relative flex h-full shrink-0 flex-col", hidden && "hidden")}
			style={{ width: fillWidth ? "100%" : width }}
		>
			{children}
			{wide && !hidden ? (
				<PaneSplitter
					width={width}
					min={LIST_PANE_MIN}
					max={limit}
					collapse={fold ? { at: LIST_PANE_COLLAPSE_AT, run: fold } : undefined}
					onResize={onResize}
					onDragChange={onDragChange}
					onReset={() => onResize(Math.min(available / 2, limit))}
					label={resizeLabel}
				/>
			) : null}
		</aside>
	);
}

/** The legacy messages view keeps its established Back affordance for single-chat mode. */
export function RestoreWorkspaceList({
	label,
	onRestore,
	back = false,
}: {
	label: string;
	onRestore: () => void;
	back?: boolean;
}) {
	return (
		<SidebarToggleButton
			data-restore-workspace-list
			side="left"
			label={label}
			expanded={false}
			back={back}
			onClick={onRestore}
		/>
	);
}

/** Return focus to the matching control after React has switched the visible pane. */
export function useWorkspaceListFocus(
	container: RefObject<HTMLDivElement | null>,
	manualFolded: boolean,
	spaceFolded: boolean,
) {
	const pending = useRef<"restore" | "splitter" | null>(null);
	useLayoutEffect(() => {
		const target =
			pending.current === "restore" && manualFolded
				? "[data-restore-workspace-list]"
				: pending.current === "splitter" && !manualFolded && !spaceFolded
					? '[data-work-views-area="list"] [data-layout-splitter]'
					: null;
		if (!target) return;
		pending.current = null;
		container.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
	}, [container, manualFolded, spaceFolded]);
	return (target: NonNullable<typeof pending.current>) => {
		pending.current = target;
	};
}
