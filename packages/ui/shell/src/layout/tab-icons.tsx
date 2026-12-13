import { ChatGlyph, TaskGlyph } from "@yonder/ui-components";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { createLucideIcon, type LucideIcon } from "lucide-react";
import type { TabId } from "../navigation/routes.ts";

const Cloud = createLucideIcon("MemoryCloud", [
	["path", { d: "M7 19a5 5 0 0 1-.8-9.94 6.2 6.2 0 0 1 11.6 0A5 5 0 0 1 17 19Z", key: "cloud" }],
]);
const Lightbulb = createLucideIcon("IdeaBulb", [
	["path", { d: "M8.5 14C8 12 5 11.5 5 8.5c0-7.5 14-7.5 14 0 0 3-3 3.5-3.5 5.5M9 17h6m-5 3h4", key: "bulb" }],
]);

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
