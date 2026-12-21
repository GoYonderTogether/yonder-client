import type { Schedule } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { useSidePanel } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { localDay } from "../items-format.ts";
import { SchedulePanel } from "../schedule-panel.tsx";
import { dayName, memoryFormat } from "./memory-format.ts";

export function upcomingPlans(schedules: Schedule[], now: Date) {
	return schedules
		.flatMap((plan) => {
			if (plan.archived || plan.status !== "active" || !plan.nextRunAt) return [];
			const at = new Date(plan.nextRunAt);
			return at > now ? [{ id: plan.id, title: plan.title, at }] : [];
		})
		.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export function UpcomingPlans({ plans, now }: { plans: ReturnType<typeof upcomingPlans>; now: Date }) {
	const { t, i18n } = useTranslation();
	const side = useSidePanel();
	const [expanded, toggle] = useState(false);
	return (
		<div className="mt-[var(--spacing-4)]">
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
						onClick={() =>
							side.open({
								key: `schedule:${plan.id}`,
								title: plan.title,
								fillWorkspace: true,
								content: <SchedulePanel scheduleId={plan.id} />,
							})
						}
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
