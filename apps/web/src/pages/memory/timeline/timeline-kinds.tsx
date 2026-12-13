import { RecordingGlyph } from "@yonder/ui-components";
import { CornerDownRight, Lightbulb, type LucideIcon } from "lucide-react";
import type { StepKind, TimelineStep } from "./timeline-types.ts";

const icons: Partial<Record<StepKind, LucideIcon>> = {
	thought: Lightbulb,
	decision: CornerDownRight,
	recording: RecordingGlyph,
};

export function KindIcon({ kind }: Pick<TimelineStep, "kind">) {
	const Icon = icons[kind];
	if (!Icon) return null;
	return <Icon aria-hidden className="mr-[var(--spacing-1)] inline size-[var(--icon-sm)]" />;
}
