import { Button } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { PanelRight } from "lucide-react";
import type { RefObject } from "react";
import type { SideStack } from "./side-layers.tsx";

/** Brings back a collapsed side panel from the header, with the number of its open tabs. */
export function SideRevealButton({ side, container }: { side: SideStack; container: RefObject<HTMLElement | null> }) {
	return (
		<Button
			data-detail-reveal=""
			aria-label={side.labels.expand}
			title={side.labels.expand}
			aria-expanded={false}
			size="sm"
			variant="secondary"
			className="ms-[var(--spacing-2)] px-[var(--spacing-2)]"
			onClick={() => {
				if (side.active) side.onActivate(side.active);
				requestAnimationFrame(() =>
					container.current?.querySelector<HTMLButtonElement>('[data-detail-pane] [aria-selected="true"]')?.focus(),
				);
			}}
		>
			<PanelRight size={ICON_SIZE.sm} aria-hidden="true" />
			{side.tabs.length > 1 ? <span className="text-micro font-medium tabular-nums">{side.tabs.length}</span> : null}
		</Button>
	);
}
