import type { ItemSummary } from "@yonder/protocol";
import { ListRow, type RowAction } from "@yonder/ui-components";
import { useItem, useItemActions, useItemPendingReply } from "@yonder/ui-data";
import type { TFunction } from "i18next";
import { LoaderCircle, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../app/app-notice.tsx";
import { itemFailure, itemTrailingKey } from "./items-format.ts";
import { UnreadBadge } from "./unread-badge.tsx";

/** The state word, coloured by what it means: a wait is the accent, a pause is quiet. */
function stateClass(item: ItemSummary): string {
	const base = "shrink-0 text-caption";
	if (item.state === "waiting_user") return `${base} text-[var(--color-accent-text)]`;
	if (item.state === "paused") return `${base} text-[var(--color-text-tertiary)]`;
	return `${base} text-[var(--color-text-secondary)]`;
}

/**
 * One row: the title, the Bot that owns it, and the status or elapsed time.
 */
export function ItemRow({
	item,
	selected,
	unreadCount,
	botName,
	onOpen,
	actions,
}: {
	item: ItemSummary;
	selected: boolean;
	unreadCount?: number | undefined;
	botName: string | null;
	onOpen: () => void;
	actions: readonly RowAction[];
}) {
	const { t, i18n } = useTranslation();
	const notice = useAppNotice();
	const detail = useItem(item.state === "running" ? item.id : null);
	const { cancel } = useItemActions();
	const meta = [
		item.source === "meeting" ? t("meetingRecorder.name") : null,
		botName,
		detail.data?.activity?.currentLabel,
	]
		.filter(Boolean)
		.join(" · ");
	const word = itemTrailingKey(item);
	const reply = useItemPendingReply(item);
	const startedAt = reply?.createdAt ?? (item.state === "running" ? item.startedAt : null);
	const status = startedAt ? (
		<ItemRuntime startedAt={startedAt} />
	) : word ? (
		<span className={stateClass(item)}>{t(word)}</span>
	) : null;
	const failure =
		item.state === "failed" && item.failureReason ? itemFailure(item.failureReason, i18n.language).text : null;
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
			title={item.title}
			trailing={<UnreadBadge count={unreadCount} />}
			subtitle={
				meta || status || failure ? (
					<span className="flex flex-col text-[var(--color-text-tertiary)]">
						<span className="flex min-w-0 items-center gap-[var(--spacing-1)]">
							{meta ? <span className="truncate">{meta}</span> : null}
							{meta && status ? <span aria-hidden="true">·</span> : null}
							{status}
						</span>
						{failure ? <span className="text-[var(--color-danger)]">{failure}</span> : null}
					</span>
				) : undefined
			}
		/>
	);
}

function ItemRuntime({ startedAt }: { startedAt: string }) {
	const { t } = useTranslation();
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 15_000);
		return () => window.clearInterval(timer);
	}, []);
	const elapsed = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
	return (
		<span className="inline-flex shrink-0 items-center gap-[var(--spacing-1)] whitespace-nowrap tabular-nums">
			<LoaderCircle aria-hidden="true" className="size-[var(--text-micro)] shrink-0 motion-safe:animate-spin" />
			<span>{Number.isFinite(elapsed) ? runtimeLabel(elapsed, t) : t("tasks.itemStateRunning")}</span>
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
