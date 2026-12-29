import type { Run } from "@yonder/protocol";
import { TaskIcon } from "@yonder/ui-components";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CalendarClock, ChevronRight, Target } from "lucide-react";
import { useTranslation } from "react-i18next";
import { GoalPanel } from "./goal-panel.tsx";
import { SchedulePanel } from "./schedule-panel.tsx";

type Reference = NonNullable<NonNullable<Run["activity"]>[number]["ref"]>;

const row =
	"flex min-h-[var(--control-sm)] w-[var(--message-bubble-width)] max-w-[var(--width-form)] cursor-pointer items-center gap-[var(--spacing-2)] text-start text-caption message-reply-reference";
const normal = "text-[var(--color-text-secondary)]";
const icon = { size: ICON_SIZE.sm, className: "shrink-0", "aria-hidden": true };

export function ReplyReferences({ run }: { run: Run }) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	if (!side) return null;
	const plans = new Map<string, Reference>();
	for (const { ref } of run.activity ?? []) {
		if (ref?.kind === "schedule" || ref?.kind === "goal") plans.set(`${ref.kind}:${ref.id}`, ref);
	}
	return Array.from(plans, ([key, entry]) => {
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
