import type { Schedule } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { useSidePanel } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { localDay } from "../items-format.ts";
import { orderPlans } from "../schedule-format.ts";
import { SchedulePanel } from "../schedule-panel.tsx";
import { TaskIcon } from "../task-icon.tsx";
import { dayName, memoryFormat } from "./memory-format.ts";

export function upcomingPlans(schedules: Schedule[], now: Date) {
	return orderPlans(schedules, { mode: "timeline", now }).map(({ plan, nextRunMs }) => ({
		id: plan.id,
		title: plan.title,
		at: new Date(nextRunMs),
	}));
}

export function UpcomingPlans({
	plans,
	now,
	onSelect,
}: {
	onSelect?: () => void;
	plans: ReturnType<typeof upcomingPlans>;
	now: Date;
}) {
	const { t, i18n } = useTranslation();
	const side = useSidePanel();
	const [expanded, toggle] = useState(false);
	return (
		<div className="px-[var(--spacing-5)] pt-[var(--spacing-1)] pb-[var(--spacing-5)]">
			<ListGroup title={t("tasks.watchSchedules")}>
				{(expanded ? plans : plans.slice(0, 3)).map((plan) => (
					<ListRow
						key={plan.id}
						title={plan.title}
						leading={
							<time
								dateTime={plan.at.toISOString()}
								className="min-w-[5em] text-caption tabular-nums text-[var(--color-text-secondary)]"
							>
								{dayName(localDay(plan.at), now, t, i18n.language).name} {memoryFormat.time(plan.at, i18n.language)}
							</time>
						}
						chevron
						onClick={() => {
							onSelect?.();
							side.open({
								key: `schedule:${plan.id}`,
								title: plan.title,
								icon: <TaskIcon title={plan.title} variant="soft" />,
								fillWorkspace: true,
								content: <SchedulePanel scheduleId={plan.id} />,
							});
						}}
					/>
				))}
				{plans.length > 3 ? (
					<ListRow
						tone="accent"
						title={expanded ? t("memory.collapseAll") : t("memory.expandAll", { count: plans.length })}
						onClick={() => toggle(!expanded)}
					/>
				) : null}
			</ListGroup>
		</div>
	);
}
