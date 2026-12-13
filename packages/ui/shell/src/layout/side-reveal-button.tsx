import { Button } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { PanelRightOpen } from "lucide-react";
import type { RefObject } from "react";
import type { SideStack } from "./side-layers.tsx";

export function SideRevealButton({ side, container }: { side: SideStack; container: RefObject<HTMLElement | null> }) {
	const tab = side.tabs.find(({ key }) => key === side.active);
	const current = tab?.pages.at(-1);
	if (!tab || !current) return null;
	return (
		<Button
			data-detail-reveal
			size="sm"
			variant="ghost"
			pill
			aria-label={side.labels.expand}
			aria-description={current.title}
			title={current.title}
			aria-expanded={false}
			className="glass-control max-w-[min(32vi,var(--width-menu))]"
			onClick={() => {
				side.onActivate(tab.key);
				requestAnimationFrame(() =>
					container.current
						?.querySelector<HTMLElement>(
							'[data-detail-pane] :is([aria-selected="true"], [data-sidebar-toggle="right"])',
						)
						?.focus({ preventScroll: true }),
				);
			}}
		>
			<span className="shrink-0">{current.icon ?? <PanelRightOpen size={ICON_SIZE.sm} aria-hidden="true" />}</span>
			<span className="truncate">{current.title}</span>
			{side.tabs.length > 1 ? <span className="text-micro tabular-nums">{side.tabs.length}</span> : null}
		</Button>
	);
}
