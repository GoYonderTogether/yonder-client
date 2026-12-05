import type { RefObject } from "react";
import type { SideStack } from "./side-layers.tsx";
import { SidebarToggleButton } from "./sidebar-toggle-button.tsx";

/** Brings back a collapsed side panel from the header, with the number of its open tabs. */
export function SideRevealButton({ side, container }: { side: SideStack; container: RefObject<HTMLElement | null> }) {
	return (
		<SidebarToggleButton
			data-detail-reveal=""
			side="right"
			label={side.labels.expand}
			expanded={false}
			count={side.tabs.length > 1 ? side.tabs.length : 0}
			onClick={() => {
				if (side.active) side.onActivate(side.active);
				requestAnimationFrame(() =>
					container.current?.querySelector<HTMLButtonElement>('[data-detail-pane] [aria-selected="true"]')?.focus(),
				);
			}}
		/>
	);
}
