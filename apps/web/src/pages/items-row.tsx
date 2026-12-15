import type { ItemSummary } from "@yonder/protocol";
import { ListRow, type RowAction } from "@yonder/ui-components";
import { useItem, useItemActions, useItemPendingReply } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { LoaderCircle, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../app/app-notice.tsx";
import { useReadingSource } from "../app/reading-source.tsx";
import { itemSubtitle } from "./items-format.ts";
import { UnreadBadge } from "./unread-badge.tsx";

/**
 * One row of the task stream (tasks-redesign SPEC §3.3): the title and one line of real life under
 * it. No Bot name, no status word: a running task shows what it is doing, a waiting one shows the
 * question, a finished one shows what it produced.
 */
export function ItemRow({
	item,
	selected,
	unreadCount,
	onOpen,
	actions,
}: {
	item: ItemSummary;
	selected: boolean;
	unreadCount?: number | undefined;
	onOpen: () => void;
	actions: readonly RowAction[];
}) {
	const { t, i18n } = useTranslation();
	const reading = useReadingSource();
	const notice = useAppNotice();
	const detail = useItem(item.state === "running" ? item.id : null);
	const { cancel } = useItemActions();
	const reply = useItemPendingReply(item);
	// A task is live while it runs and while its reply is still coming: a finished item whose answer
	// has not arrived yet keeps the same timer it had a moment ago.
	const startedAt = reply?.createdAt ?? (item.state === "running" ? item.startedAt : null);
	const running = startedAt !== null;
	const subtitle = itemSubtitle(item, i18n.language, t, detail.data?.activity?.currentLabel ?? null);
	return (
		<ListRow
			actions={
				detail.data?.cancellable
					? [
							{
								label: t("botStatus.stopTask"),
								icon: <Square className="size-[var(--icon-sm)]" fill="currentColor" />,
								disabled: cancel.isPending,
								onSelect: () =>
									cancel.mutate(item.id, {
										onError: () =>
											notice({ key: `item-stop-${item.id}`, text: t("tasks.itemCancelFailed"), tone: "error" }),
									}),
							},
							...actions,
						]
					: actions
			}
			selected={selected}
			onClick={onOpen}
			title={
				<span ref={reading(subtitle ? item.title : t("nav.tasks"), subtitle || item.title, selected)}>
					{item.title}
				</span>
			}
			trailing={<UnreadBadge count={unreadCount} />}
			subtitle={
				running || subtitle ? (
					<span className="flex min-w-0 items-center gap-[var(--spacing-2)]">
						{running ? (
							<>
								<LoaderCircle
									aria-hidden="true"
									className="size-[var(--text-micro)] shrink-0 motion-safe:animate-spin text-[var(--color-text-tertiary)]"
								/>
								<ItemRuntime startedAt={startedAt} />
							</>
						) : null}
						{subtitle ? (
							<span
								className={`min-w-0 truncate ${
									item.state === "waiting_user"
										? "text-[var(--color-accent-text)]"
										: "text-[var(--color-text-tertiary)]"
								}`}
							>
								{subtitle}
							</span>
						) : null}
					</span>
				) : undefined
			}
		/>
	);
}

/** How long a running task has been going: minutes, then hours, in the owner's words. */
function ItemRuntime({ startedAt }: { startedAt: string }) {
	const { t } = useTranslation();
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 15_000);
		return () => window.clearInterval(timer);
	}, []);
	const elapsed = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
	return (
		<span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--color-text-tertiary)]">
			{Number.isFinite(elapsed) ? runtimeLabel(elapsed, t) : t("tasks.itemStateRunning")}
		</span>
	);
}

/** Elapsed time in whole minutes: 「已运行 1 小时 21 分」, 「已运行 5 分」, or 「刚开始」 under a minute. */
export function runtimeLabel(seconds: number, t: TFunction): string {
	const total = Math.floor(seconds / 60);
	if (total < 1) return t("tasks.itemRuntimeStarting");
	const hours = Math.floor(total / 60);
	const minutes = total % 60;
	const duration =
		hours > 0 ? t("tasks.itemDurationHours", { hours, minutes }) : t("tasks.itemDurationMinutes", { minutes });
	return t("tasks.itemRuntime", { duration });
}
