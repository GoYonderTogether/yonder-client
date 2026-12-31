import { Icon } from "lucide-react";
import type { TabId } from "../navigation/routes.ts";

// The bookmark and the bell clapper are cut into the solid silhouettes. Filling the
// outline path would lose those details and add a second edge under the moving lens.
const icons = {
	ai: {
		outline:
			"M12 2.7c5.5 0 9.65 3.96 9.65 9.03S17.5 20.8 12 20.8q-2.1 0-3.96-.72L3 21.4l1.4-4.57a8.5 8.5 0 0 1-2.05-5.1C2.35 6.66 6.5 2.7 12 2.7Z",
		solid:
			"M12 1.8c6.04 0 10.55 4.31 10.55 9.93S18.04 21.7 12 21.7q-2.08 0-4-.68l-4.76 1.25q-1.56.38-1.1-1.16l1.25-4.1a9.2 9.2 0 0 1-1.94-5.28C1.45 6.11 5.96 1.8 12 1.8Z",
	},
	memory: {
		outline:
			"M7 2.7h10.7q2.7 0 2.7 2.8v13q0 2.8-2.7 2.8H7q-3.4 0-3.4-3.4V6.1q0-3.4 3.4-3.4ZM11.3 3v7l2.45-1.7L16.2 10V3",
		solid:
			"M7 1.8h3.5v8.6q0 1.25 1.07.59l2.18-1.48 2.18 1.48q1.07.66 1.07-.59V1.8h.7q3.6 0 3.6 3.7v13q0 3.7-3.6 3.7H7q-4.3 0-4.3-4.3V6.1q0-4.3 4.3-4.3Z",
	},
	tasks: {
		outline:
			"M5.15 10.1a6.85 6.85 0 0 1 13.7 0q0 3.05 1.76 5.55Q21.72 17.5 19.5 17.5h-15q-2.22 0-1.11-1.85Q5.15 13.15 5.15 10.1ZM9.9 20.25q2.1 2.05 4.2 0",
		solid:
			"M4.25 10.1a7.75 7.75 0 0 1 15.5 0q0 2.85 1.65 5.1 1.86 3.2-1.9 3.2h-15q-3.76 0-1.9-3.2 1.65-2.25 1.65-5.1ZM9 19.9h6a3.15 3.15 0 0 1-6 0Z",
	},
	people: {
		outline:
			"M14 8a4 4 0 1 1-8 0a4 4 0 1 1 8 0ZM2.5 20v-1a5 5 0 0 1 5-5h5a5 5 0 0 1 5 5v1M17 4.5a4 4 0 0 1 0 7M19 14.8q2.5 1.1 2.5 4.2v1",
		solid:
			"M14.85 8a4.85 4.85 0 1 1-9.7 0a4.85 4.85 0 1 1 9.7 0ZM1.6 19a5.9 5.9 0 0 1 5.9-5.9h5a5.9 5.9 0 0 1 5.9 5.9v1q0 1-1 1H2.6q-1 0-1-1ZM15.7 3.4a4.7 4.7 0 0 1 0 9.2a7.2 7.2 0 0 0 0-9.2ZM18 13.5q4.4.8 4.4 5.5v1q0 1-1 1H20v-2q0-3.3-2-5.5Z",
	},
} satisfies Record<TabId, { outline: string; solid: string }>;

export function TabIcon({ tab, selected = false }: { tab: TabId; selected?: boolean }) {
	const icon = icons[tab];
	return (
		<Icon
			iconNode={[["path", { d: selected ? icon.solid : icon.outline, key: tab }]]}
			aria-hidden="true"
			data-tab-icon={tab}
			className="size-[var(--icon-lg)] shrink-0"
			viewBox="0 0 24 24"
			fill={selected ? "currentColor" : "none"}
			color={selected ? "none" : "currentColor"}
			strokeWidth={selected ? 0 : 1.85}
		/>
	);
}
