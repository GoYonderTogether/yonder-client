import type { ItemSummary, Run } from "@yonder/protocol";
import { useItems } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Check, ChevronRight, CircleDashed, CircleX, Clock3, ListTodo, Pause } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { activityState } from "./bot-status/activity-item.ts";
import { GoalPanel } from "./goal-panel.tsx";
import { SchedulePanel } from "./schedule-panel.tsx";
import { shortTaskTitle } from "./short-task-title.ts";
import { TaskIcon } from "./task-icon.tsx";

type Reference = NonNullable<NonNullable<Run["activity"]>[number]["ref"]>;

export function ReplyReferences({ run }: { run: Run | null | undefined }) {
	const unique = new Map<string, Reference>();
	for (const step of run?.activity ?? []) {
		if (step.ref) unique.set(`${step.ref.kind}:${step.ref.id}`, step.ref);
	}
	if (!unique.size) return null;
	const entries = [...unique];
	return entries.some(([, entry]) => entry.kind === "item") ? (
		<TaskReferences entries={entries} />
	) : (
		<ReferenceLinks entries={entries} />
	);
}

const taskIcons = {
	running: CircleDashed,
	completed: Check,
	failed: CircleX,
	cancelled: CircleX,
	paused: Pause,
	waiting_user: Clock3,
};

function TaskReferences({ entries }: { entries: [string, Reference][] }) {
	// The shared list is refreshed by subtask.updated. An absent item may simply be on an older page.
	const items = useItems();
	const tasks = items.isSuccess && !items.isPlaceholderData ? items.data.pages.flatMap((page) => page.items) : [];
	return <ReferenceLinks entries={entries} tasks={tasks} />;
}

function ReferenceLinks({ entries, tasks }: { entries: [string, Reference][]; tasks?: ItemSummary[] }) {
	const { t, i18n } = useTranslation();
	const navigate = useNavigate();
	const side = useOptionalSidePanel();
	return entries.map(([key, entry]) => {
		if (entry.kind === "item") {
			const item = tasks?.find((task) => task.id === entry.id);
			const state = item && activityState(item);
			const Icon = (item && taskIcons[item.state]) || ListTodo;
			return (
				<button
					key={key}
					type="button"
					title={entry.title}
					className="flex min-h-[var(--control-sm)] w-[var(--message-bubble-width)] max-w-[var(--width-form)] cursor-pointer items-center gap-[var(--spacing-2)] text-start text-caption text-[var(--color-text-secondary)] hover:underline focus-visible:underline"
					data-message-reference=""
					onClick={() => navigate(`/tasks/${encodeURIComponent(entry.id)}`)}
				>
					<Icon size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
					<span className="flex-1 truncate">{shortTaskTitle(entry.title)}</span>
					{state && <span className="shrink-0">{t(state)}</span>}
					<ChevronRight size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
				</button>
			);
		}
		if (!side) return null;
		const open = () => {
			const content =
				entry.kind === "schedule" ? <SchedulePanel scheduleId={entry.id} /> : <GoalPanel goalId={entry.id} />;
			side.open({ key, title: entry.title, icon: <TaskIcon title={entry.title} variant="soft" />, content });
		};
		const instant = entry.at ? Date.parse(entry.at) : NaN;
		const time = Number.isFinite(instant)
			? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }).format(instant)
			: undefined;
		const label = entry.kind === "schedule" ? "botStatus.referenceSchedule" : "botStatus.referenceGoal";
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
