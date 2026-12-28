import type { ItemSummary, Run } from "@yonder/protocol";
import { TaskIcon } from "@yonder/ui-components";
import { useItems } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import {
	CalendarClock,
	Check,
	ChevronDown,
	ChevronRight,
	CircleAlert,
	CircleDashed,
	CircleX,
	ListTodo,
	Pause,
	Target,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { activityState } from "./bot-status/activity-item.ts";
import { GoalPanel } from "./goal-panel.tsx";
import { SchedulePanel } from "./schedule-panel.tsx";
import { shortTaskTitle } from "./short-task-title.ts";

type Reference = NonNullable<NonNullable<Run["activity"]>[number]["ref"]>;

export function ReplyReferences({
	run,
	repeatedTopics,
}: {
	run: Run | null | undefined;
	repeatedTopics?: ReadonlySet<string> | undefined;
}) {
	const unique = new Map<string, Reference>();
	for (const step of run?.activity ?? []) {
		if (step.ref?.kind === "item" && repeatedTopics?.has(step.ref.id)) continue;
		if (step.ref) unique.set(`${step.ref.kind}:${step.ref.id}`, step.ref);
	}
	if (!unique.size) return null;
	const entries = [...unique.values()];
	const tasks = entries.filter((entry) => entry.kind === "item");
	return (
		<>
			{tasks.length > 0 && <TaskReferences key={run?.id} entries={tasks} />}
			{entries.length > tasks.length && <PlanReferences entries={entries.filter((entry) => entry.kind !== "item")} />}
		</>
	);
}

const taskIcons = {
	running: CircleDashed,
	completed: Check,
	failed: CircleX,
	cancelled: CircleX,
	paused: Pause,
	waiting_user: CircleAlert,
};
const row =
	"flex min-h-[var(--control-sm)] w-[var(--message-bubble-width)] max-w-[var(--width-form)] cursor-pointer items-center gap-[var(--spacing-2)] text-start text-caption message-reply-reference";
const normal = "text-[var(--color-text-secondary)]";
const icon = { size: ICON_SIZE.sm, className: "shrink-0", "aria-hidden": true };

function Fold({ label, children, done = false }: { label: string | null; children: ReactNode; done?: boolean }) {
	const [open, setOpen] = useState(false);
	if (!label) return children;
	return (
		<>
			<button type="button" className={`${row} ${normal}`} aria-expanded={open} onClick={() => setOpen(!open)}>
				{done ? <Check {...icon} /> : <ListTodo {...icon} />}
				{label}
				<ChevronDown {...icon} className={open ? "shrink-0 rotate-180" : "shrink-0"} />
			</button>
			{open && children}
		</>
	);
}

const visibleRunning = 3;

function TaskReferences({ entries }: { entries: Reference[] }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	// The shared list is refreshed by subtask.updated. An absent item may simply be on an older page.
	const items = useItems();
	const byId = new Map<string, ItemSummary>();
	if (items.isSuccess && !items.isPlaceholderData) {
		// Pages are newest first. Keep the live state when cached history overlaps.
		for (const page of items.data.pages) {
			for (const item of page.items) if (!byId.has(item.id)) byId.set(item.id, item);
		}
	}
	const attention: ReactNode[] = [],
		running: ReactNode[] = [],
		other: ReactNode[] = [],
		completed: ReactNode[] = [],
		cancelled: ReactNode[] = [];
	for (const entry of entries) {
		const item = byId.get(entry.id);
		const state = item && activityState(item);
		const Icon = (item && taskIcons[item.state]) || ListTodo;
		const color =
			item?.state === "waiting_user"
				? "text-[var(--color-warning)]"
				: item?.state === "failed"
					? "text-[var(--color-danger)]"
					: normal;
		const button = (
			<button
				key={entry.id}
				type="button"
				title={entry.title}
				className={`${row} ${color}`}
				data-message-reference=""
				onClick={() => {
					const target = `/tasks/${encodeURIComponent(entry.id)}`;
					const fromAi = typeof window !== "undefined" && window.location.pathname.startsWith("/ai");
					if (fromAi) navigate(target, { state: { tabLocation: window.location.pathname } });
					else navigate(target);
				}}
			>
				<Icon {...icon} />
				<span className="min-w-0 flex-1 wrap-anywhere">{shortTaskTitle(entry.title)}</span>
				{state && <span className={item?.state === "completed" ? "sr-only" : "shrink-0"}>{t(state)}</span>}
				<ChevronRight {...icon} />
			</button>
		);
		switch (item?.state) {
			case "waiting_user":
			case "failed":
				attention.push(button);
				break;
			case "running":
				running.push(button);
				break;
			case "completed":
				completed.push(button);
				break;
			case "cancelled":
				cancelled.push(button);
				break;
			default:
				other.push(button);
		}
	}
	return (
		<>
			{attention}
			{running.slice(0, visibleRunning)}
			<Fold
				label={
					running.length > visibleRunning
						? t("botStatus.moreRunning", { count: running.length - visibleRunning })
						: null
				}
			>
				{running.slice(visibleRunning)}
			</Fold>
			{other}
			<Fold label={cancelled.length > 1 ? t("botStatus.cancelledTasks", { count: cancelled.length }) : null}>
				{cancelled}
			</Fold>
			<Fold done label={completed.length > 1 ? t("botStatus.completedTasks", { count: completed.length }) : null}>
				{completed}
			</Fold>
		</>
	);
}

function PlanReferences({ entries }: { entries: Reference[] }) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	if (!side) return null;
	return entries.map((entry) => {
		const key = `${entry.kind}:${entry.id}`;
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
		const Icon = entry.kind === "schedule" ? CalendarClock : Target;
		return (
			<button
				key={key}
				type="button"
				className={`${row} ${normal}`}
				data-message-reference=""
				aria-label={[t(label, { title: entry.title }), time].filter(Boolean).join(" · ")}
				title={entry.title}
				onClick={open}
			>
				<Icon {...icon} />
				<span className="flex-1 truncate">{entry.title}</span>
				{time && (
					<time className="max-w-[55%] text-end leading-tight wrap-anywhere" dateTime={entry.at}>
						{time}
					</time>
				)}
				<ChevronRight {...icon} />
			</button>
		);
	});
}
