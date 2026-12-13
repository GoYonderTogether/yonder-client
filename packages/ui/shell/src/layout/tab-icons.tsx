import { ChatGlyph, TaskGlyph } from "@yonder/ui-components";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { Cloud, Lightbulb, type LucideIcon } from "lucide-react";
import type { TabId } from "../navigation/routes.ts";

const icons = { ai: ChatGlyph, memory: Cloud, ideas: Lightbulb, tasks: TaskGlyph } satisfies Record<TabId, LucideIcon>;

/** Both layers of the mobile lens and the desktop rail use the same drawing and bounds. */
export function TabIcon({ tab, selected }: { tab: TabId; selected: boolean }) {
	const Icon = icons[tab];
	return (
		<Icon
			aria-hidden
			className="size-[var(--icon-lg)] shrink-0 data-selected:text-[var(--color-accent)]"
			data-selected={selected || undefined}
			strokeWidth={selected ? ICON_STROKE.selected : ICON_STROKE.normal}
			fill={selected ? "currentColor" : "none"}
			fillOpacity={0.14}
		/>
	);
}
