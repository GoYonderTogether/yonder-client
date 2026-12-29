import type { ItemSummary } from "@yonder/protocol";
import { TaskIcon } from "@yonder/ui-components";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { groupItems } from "../item-groups.ts";
import { itemLatestSummary, useItemMarks, useListMarks } from "../item-updates.ts";
import { cleanSummary } from "../items-format.ts";
import { messagePreview } from "../message-preview.ts";
import { useLongPress } from "../use-long-press.ts";
import { activityIcon, activityPreview, activityState } from "./activity-item.ts";

type Actions = { openItem: (item: ItemSummary) => void; name: (id: string) => string | undefined };

// Only scroll position survives navigation. The list always follows current records.
const offsets = new Map<string, number>();

function scrollParent(element: HTMLElement | null) {
	let node = element?.parentElement;
	while (node && !node.classList.contains("overflow-y-auto")) node = node.parentElement;
	return node;
}

export function ItemGroups({ items, botId, openItem, name }: Actions & { items: ItemSummary[]; botId: string }) {
	const { t } = useTranslation();
	const marks = useListMarks(items);
	const groups = groupItems(items, marks);
	const root = useRef<HTMLUListElement>(null);
	useLayoutEffect(() => {
		const parent = scrollParent(root.current);
		const y = offsets.get(botId);
		if (parent && y !== undefined) {
			parent.scrollTop = y;
			offsets.delete(botId);
		}
	}, [botId]);
	const open = (item: ItemSummary) => {
		const parent = scrollParent(root.current);
		if (parent) offsets.set(botId, parent.scrollTop);
		openItem(item);
	};
	return (
		<ul
			ref={root}
			aria-label={t("tasks.itemHeading")}
			className="mx-[var(--spacing-2)] min-w-0 list-none divide-y divide-[var(--color-border-subtle)]"
		>
			{groups.map(({ item, mark, pending }) => (
				<TaskRow
					key={JSON.stringify([item.botMemberId, item.id])}
					item={item}
					marked={Boolean(mark)}
					pending={pending.length}
					openItem={open}
					name={name}
				/>
			))}
		</ul>
	);
}

function TaskRow({
	item,
	marked,
	pending,
	name,
	openItem,
}: Actions & { item: ItemSummary; marked: boolean; pending: number }) {
	const { t, i18n } = useTranslation();
	const originalTitle = messagePreview(item.title) || t("tasks.itemHeading");
	const title = activityPreview(item.briefTitle?.trim() || originalTitle) || t("tasks.itemHeading");
	const state = activityState(item);
	const status = state ? t(state) : "";
	const latest = item.latestSummary?.trim() || itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language);
	const summary = cleanSummary(activityPreview(latest || (item.state !== "running" && item.result) || ""), 120);
	const description = [
		pending ? t("tasks.activityUnfinished", { count: pending }) : null,
		marked ? t("tasks.activityManual") : null,
		name(item.botMemberId),
		summary && summary !== "…" && summary !== title && summary !== item.title ? summary : status,
	]
		.filter(Boolean)
		.join(" · ");
	const marks = useItemMarks(item);
	const [menu, setMenu] = useState(false);
	const interactive = marked || (item.state !== "completed" && item.state !== "cancelled");
	const { handlers } = useLongPress(interactive ? () => setMenu(true) : undefined);
	return (
		<li className="relative min-w-0">
			<button
				type="button"
				{...handlers}
				onClick={() => openItem({ ...item, title: originalTitle })}
				title={item.briefTitle ? item.title : undefined}
				aria-keyshortcuts={interactive ? "Shift+F10" : undefined}
				className="flex w-full min-w-0 cursor-pointer items-center gap-[var(--spacing-5)] py-[var(--spacing-6)] text-start select-none [-webkit-touch-callout:none] hover:opacity-80"
			>
				<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
					<span className="truncate text-h3 font-medium">{title}</span>
					{status && !description.includes(status) && <span className="sr-only">{status}</span>}
					<span className="line-clamp-2 text-body text-[var(--color-text-secondary)] wrap-anywhere">{description}</span>
				</span>
				<span className="grid size-12 shrink-0 place-items-center rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] [&>img]:size-8">
					<TaskIcon title={title} iconId={activityIcon(item)} variant="soft" />
				</span>
			</button>
			{menu && (
				<button
					type="button"
					onBlur={() => setMenu(false)}
					ref={(node) => {
						node?.focus();
					}}
					onKeyDown={(e) => {
						if (e.key === "Escape") setMenu(false);
					}}
					onClick={() => {
						setMenu(false);
						marks.toggle();
					}}
					className="glass-sheet absolute end-0 top-1/2 z-[var(--z-popover)] rounded-[var(--radius-control)] p-[var(--spacing-3)] text-body"
				>
					{t(
						marked
							? "tasks.activityUndoMark"
							: item.state === "running"
								? "tasks.activityRunningHint"
								: "tasks.activityMark",
					)}
				</button>
			)}
		</li>
	);
}
