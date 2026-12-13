import { type TaskIconId, taskIconFor } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import {
	AudioLines,
	CalendarDays,
	Camera,
	CodeXml,
	Coffee,
	Lightbulb,
	ListChecks,
	Mail,
	NotebookPen,
	Search,
	Map as TravelMap,
	Wallet,
} from "lucide-react";

const assets = {
	idea: [Lightbulb, 3],
	travel: [TravelMap, 6],
	checklist: [ListChecks, 2],
	writing: [NotebookPen, 4],
	recording: [AudioLines, 5],
	coffee: [Coffee, 3],
	calendar: [CalendarDays, 5],
	research: [Search, 6],
	code: [CodeXml, 4],
	photo: [Camera, 6],
	mail: [Mail, 1],
	finance: [Wallet, 2],
} as const satisfies Record<TaskIconId, readonly [typeof ListChecks, number]>;

/** A task hint can only select a bundled glyph. It cannot supply a URL or SVG markup. */
export function TaskIcon({ title, iconId }: { title: string; iconId?: TaskIconId | undefined }) {
	const id = taskIconFor(title, iconId);
	const [Glyph, tint] = assets[id];
	return <Glyph data-task-icon={id} aria-hidden size={ICON_SIZE.lg} color={`var(--color-avatar-${tint}-fg)`} />;
}
