import type { ItemSummary } from "@yonder/protocol";
import { ListRow, type RowAction } from "@yonder/ui-components";
import { useItem, useItemActions, useItemPendingReply } from "@yonder/ui-data";
import { LoaderCircle, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../app/app-notice.tsx";
import { itemFailure, itemTrailingKey } from "./items-format.ts";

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
	botName,
	onOpen,
	actions,
}: {
	item: ItemSummary;
	selected: boolean;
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
			subtitle={
				meta || (item.state === "failed" && item.failureReason) ? (
					<span className="flex flex-col text-[var(--color-text-tertiary)]">
						{meta}
						{item.state === "failed" && item.failureReason ? (
							<span className="text-[var(--color-danger)]">{itemFailure(item.failureReason, i18n.language).text}</span>
						) : null}
					</span>
				) : undefined
			}
			trailing={
				startedAt ? (
					<ItemRuntime startedAt={startedAt} />
				) : word ? (
					<span className={stateClass(item)}>{t(word)}</span>
				) : undefined
			}
		/>
	);
}

function ItemRuntime({ startedAt }: { startedAt: string }) {
	const { t } = useTranslation();
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, []);
	const elapsed = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
	return (
		<span className="inline-flex max-w-full items-center gap-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)] opacity-[var(--opacity-disabled)] tabular-nums">
			<LoaderCircle aria-hidden="true" className="size-[var(--text-micro)] shrink-0 motion-safe:animate-spin" />
			<span className="truncate">
				{Number.isFinite(elapsed)
					? t("tasks.itemRuntime", {
							minutes: Math.floor(elapsed / 60),
							seconds: String(elapsed % 60).padStart(2, "0"),
						})
					: t("tasks.itemStateRunning")}
			</span>
		</span>
	);
}
