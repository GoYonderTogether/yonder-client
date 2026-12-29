import type { ItemSummary } from "@yonder/protocol";
import { cn, Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, Ellipsis } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { itemLatestSummary, itemUpdatedAt, useItemMarks, useListMarks } from "../item-updates.ts";
import { cleanSummary, localDay } from "../items-format.ts";
import { messagePreview } from "../message-preview.ts";
import { useLongPress } from "../use-long-press.ts";
import { activityState } from "./activity-item.ts";
import { ItemCheck } from "./item-check.tsx";

type Row = { item: ItemSummary; at: string; marked: boolean };
type View = { expanded: boolean; latest: boolean; limit: number; folded: string[] };
type Actions = { openItem: (item: ItemSummary) => void; name: (id: string) => string | undefined };

// Only keep the view settings while the user navigates through this session, never the records.
const views = new Map<string, View>();
const offsets = new Map<string, number>();
const groupLabels = {
	active: "tasks.itemStateRunning",
	blocked: "tasks.activityBlocked",
	ended: "tasks.activityEnded",
} as const;
type Group = keyof typeof groupLabels;
const rank = { waiting_user: 0, running: 1, paused: 2, completed: 3, failed: 4, cancelled: 5 };

function groupFor(state: ItemSummary["state"]): Group {
	if (state === "completed" || state === "cancelled") return "ended";
	return state === "waiting_user" || state === "failed" ? "blocked" : "active";
}

function scrollParent(element: HTMLElement | null) {
	let node = element?.parentElement;
	while (node && !node.classList.contains("overflow-y-auto")) node = node.parentElement;
	return node;
}

export function ItemGroups({ items, botId, openItem, name }: Actions & { items: ItemSummary[]; botId: string }) {
	const marks = useListMarks(items);
	const groups: Record<Group, Row[]> = { active: [], blocked: [], ended: [] };
	items.forEach((item, index) => {
		const mark = marks[index];
		groups[mark ? "ended" : groupFor(item.state)].push({
			item,
			marked: Boolean(mark),
			at: mark || itemUpdatedAt(item),
		});
	});
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const parent = scrollParent(root.current);
		const y = offsets.get(botId);
		if (parent && y !== undefined) {
			parent.scrollTop = y;
			offsets.delete(botId);
		}
	}, [botId]);
	const open = (item: ItemSummary) => {
		offsets.set(botId, scrollParent(root.current)?.scrollTop ?? 0);
		openItem(item);
	};
	return (
		<div ref={root} className="flex min-w-0 flex-col gap-[var(--spacing-3)]">
			{(["blocked", "active", "ended"] as const).map((group) => (
				<ItemGroup
					key={group}
					storageKey={`${botId}:${group}`}
					group={group}
					rows={groups[group]}
					openItem={open}
					name={name}
				/>
			))}
		</div>
	);
}

function ItemGroup({
	rows,
	storageKey,
	group,
	openItem,
	name,
}: Actions & { rows: Row[]; storageKey: string; group: Group }) {
	const { t, i18n } = useTranslation();
	const label = t(groupLabels[group]);
	const ended = group === "ended";
	const groupId = useId();
	const [view, setView] = useState<View>(
		() => views.get(storageKey) ?? { expanded: true, latest: group === "blocked", limit: ended ? 25 : 8, folded: [] },
	);
	function update(patch: Partial<View>) {
		const next = { ...view, ...patch };
		views.set(storageKey, next);
		setView(next);
	}
	const sorted = [...rows].sort((a, b) => {
		const state = view.latest
			? 0
			: (a.marked ? rank.completed : rank[a.item.state]) - (b.marked ? rank.completed : rank[b.item.state]);
		return state || Date.parse(b.at) - Date.parse(a.at) || a.item.id.localeCompare(b.item.id);
	});
	const partitions = new Map<string, Row[]>();
	for (const row of sorted.slice(0, view.limit)) {
		const day = ended && view.latest ? localDay(new Date(row.at)) : "all";
		const batch = partitions.get(day) ?? [];
		batch.push(row);
		partitions.set(day, batch);
	}
	const more = useRef<HTMLButtonElement>(null);
	const hasMore = view.limit < rows.length;
	useEffect(() => {
		const target = more.current;
		if (!ended || !view.expanded || !hasMore || !target || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				observer.disconnect();
				setView((old) => {
					const next = { ...old, limit: Math.max(old.limit, view.limit + 20) };
					views.set(storageKey, next);
					return next;
				});
			}
		});
		observer.observe(target);
		return () => observer.disconnect();
	}, [ended, view.expanded, view.limit, hasMore, storageKey]);
	if (!rows.length) return null;
	const sort = t("tasks.activitySort", { group: label });
	return (
		<section aria-label={label}>
			<div className="group/heading flex items-center text-caption text-[var(--color-text-secondary)]">
				<h3 className="min-w-0 flex-1">
					<button
						type="button"
						aria-expanded={view.expanded}
						aria-controls={groupId}
						className="flex min-h-9 w-full items-center gap-[var(--spacing-1)] px-[var(--spacing-2)] text-start font-medium pointer-coarse:min-h-11"
						onClick={() => update({ expanded: !view.expanded })}
					>
						{label}
						{group === "blocked" && <span className="text-[var(--color-text-tertiary)]">{rows.length}</span>}
						<ChevronDown
							size={ICON_SIZE.sm}
							aria-hidden
							className={cn(
								"transition-opacity",
								view.expanded
									? "pointer-fine:opacity-0 group-hover/heading:opacity-100 group-focus-within/heading:opacity-100"
									: "-rotate-90",
							)}
						/>
					</button>
				</h3>
				<Menu
					label={sort}
					items={[
						{ id: "status", label: t("tasks.activityStatus"), checked: !view.latest },
						{ id: "updated", label: t("tasks.activityUpdated"), checked: view.latest },
					]}
					onSelect={(id) => update({ latest: id === "updated" })}
					trigger={(props) => (
						<button
							type="button"
							{...props}
							aria-label={sort}
							className="grid size-8 place-items-center rounded-full hover:bg-[var(--color-bg-hover)] pointer-coarse:size-11"
						>
							<Ellipsis size={ICON_SIZE.sm} aria-hidden />
						</button>
					)}
				/>
			</div>
			<div id={groupId} hidden={!view.expanded}>
				{Array.from(partitions, ([day, batch]) => {
					const hidden = view.folded.includes(day);
					return (
						<div key={day}>
							{day !== "all" && (
								<button
									type="button"
									className="flex min-h-9 items-center gap-[var(--spacing-1)] px-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]"
									aria-expanded={!hidden}
									onClick={() =>
										update({ folded: hidden ? view.folded.filter((s) => s !== day) : [...view.folded, day] })
									}
								>
									{new Date(batch[0]?.at ?? day).toLocaleDateString(i18n.language, { dateStyle: "medium" })}
									<ChevronDown size={ICON_SIZE.sm} aria-hidden className={hidden ? "-rotate-90" : ""} />
								</button>
							)}
							{!hidden && (
								<ul aria-label={day === "all" ? label : day}>
									{batch.map((row) => (
										<TaskRow key={`${row.item.botMemberId}:${row.item.id}`} row={row} openItem={openItem} name={name} />
									))}
								</ul>
							)}
						</div>
					);
				})}
				{hasMore && (
					<button
						type="button"
						ref={more}
						onClick={() => update({ limit: view.limit + (ended ? 20 : 8) })}
						className="min-h-9 px-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)] hover:underline"
					>
						{t("tasks.activityMore")}
					</button>
				)}
			</div>
		</section>
	);
}

function TaskRow({ row: { item, marked }, name, openItem }: Actions & { row: Row }) {
	const { t, i18n } = useTranslation();
	const originalTitle = messagePreview(item.title) || t("tasks.itemHeading");
	const title = item.briefTitle?.trim() || originalTitle;
	const group = groupFor(item.state);
	const latest = itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language);
	const summary = group === "blocked" ? cleanSummary(latest || item.latestSummary || item.result || "") : latest;
	const state = activityState(item);
	const label = [
		marked ? t("tasks.activityManual") : null,
		marked && item.state === "running" ? t("tasks.activityStillRunning") : state ? t(state) : null,
		name(item.botMemberId),
		summary !== title ? summary : null,
	]
		.filter(Boolean)
		.join(" · ");
	const marks = useItemMarks(item);
	const [menu, setMenu] = useState(false);
	const interactive = marked || group !== "ended";
	const { handlers } = useLongPress(interactive ? () => setMenu(true) : undefined);
	return (
		<li className="relative flex min-w-0 items-start rounded-[var(--radius-control)] px-[var(--spacing-1)] py-[var(--spacing-1)] hover:bg-[var(--color-bg-hover)] focus-within:bg-[var(--color-bg-hover)]">
			<ItemCheck
				state={item.state}
				title={title}
				marked={marked}
				onToggle={interactive ? () => marks.toggle() : undefined}
			/>
			<button
				type="button"
				{...handlers}
				onClick={() => openItem({ ...item, title: originalTitle })}
				title={item.briefTitle ? item.title : undefined}
				className="flex min-w-0 flex-1 flex-col gap-[calc(var(--spacing-1)/2)] py-[var(--spacing-1)] pe-[var(--spacing-2)] text-start select-none [-webkit-touch-callout:none] pointer-coarse:min-h-11"
			>
				<span className="w-full overflow-hidden text-body text-[length:calc((var(--text-body)_+_var(--text-caption))_/2)] font-medium whitespace-nowrap [mask-image:linear-gradient(to_right,black_calc(100%_-_1rem),transparent)]">
					{title}
				</span>
				<span
					className={cn(
						"w-full text-caption",
						group === "blocked" && !marked
							? "line-clamp-2 wrap-anywhere text-[var(--color-text-secondary)]"
							: "block overflow-hidden whitespace-nowrap text-[var(--color-text-tertiary)] [mask-image:linear-gradient(to_right,black_calc(100%_-_1rem),transparent)]",
					)}
				>
					{label}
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
					className="glass-sheet absolute end-0 top-full z-[var(--z-popover)] rounded-[var(--radius-control)] p-[var(--spacing-3)] text-body"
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
