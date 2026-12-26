import { ChatGlyph, TaskGlyph } from "@yonder/ui-components";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { createLucideIcon, type LucideIcon, Users } from "lucide-react";
import type { TabId } from "../navigation/routes.ts";

const Cloud = createLucideIcon("MemoryCloud", [
	["path", { d: "M7 19a5 5 0 0 1-.8-9.94 6.2 6.2 0 0 1 11.6 0A5 5 0 0 1 17 19Z", key: "cloud" }],
]);
const icons = { ai: ChatGlyph, memory: Cloud, tasks: TaskGlyph, people: Users } satisfies Record<TabId, LucideIcon>;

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
