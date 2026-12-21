import type { Run } from "@yonder/protocol";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { GoalPanel } from "./goal-panel.tsx";
import { SchedulePanel } from "./schedule-panel.tsx";
import { TaskIcon } from "./task-icon.tsx";

type Reference = NonNullable<NonNullable<Run["activity"]>[number]["ref"]>;

export function ReplyReferences({ run }: { run: Run | null | undefined }) {
	const unique = new Map<string, Reference>();
	for (const step of run?.activity ?? []) {
		if (step.ref) unique.set(`${step.ref.kind}:${step.ref.id}`, step.ref);
	}
	return unique.size ? <ReferenceLinks entries={[...unique]} /> : null;
}

function ReferenceLinks({ entries }: { entries: [string, Reference][] }) {
	const { t, i18n } = useTranslation();
	const navigate = useNavigate();
	const side = useOptionalSidePanel();
	return entries.map(([key, entry]) => {
		const open = () => {
			if (entry.kind === "item") return void navigate(`/tasks/${encodeURIComponent(entry.id)}`);
			const content =
				entry.kind === "schedule" ? <SchedulePanel scheduleId={entry.id} /> : <GoalPanel goalId={entry.id} />;
			side?.open({ key, title: entry.title, icon: <TaskIcon title={entry.title} variant="soft" />, content });
		};
		const instant = entry.at ? Date.parse(entry.at) : NaN;
		const time = Number.isFinite(instant)
			? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(instant)
			: undefined;
		const label =
			entry.kind === "schedule"
				? "botStatus.referenceSchedule"
				: entry.kind === "goal"
					? "botStatus.referenceGoal"
					: "botStatus.referenceItem";
		if (!side && entry.kind !== "item") return null;
		return (
			<button
				key={key}
				type="button"
				className="inline-flex min-h-[var(--control-sm)] max-w-full cursor-pointer items-center gap-[var(--spacing-1)] text-start text-caption text-[var(--color-text-secondary)] hover:underline focus-visible:underline"
				data-message-reference=""
				onClick={open}
			>
				<span className="truncate">
					{t(label, { title: entry.title })}
					{time ? ` · ${time}` : ""}
				</span>
				<ChevronRight size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
			</button>
		);
	});
}
