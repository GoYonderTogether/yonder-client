import type { BotStatusEntry, ItemSummary, TaskIconId } from "@yonder/protocol";
import { cn, Disclosure, TaskIcon } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { CircleAlert, CircleCheck, CirclePause, CircleSlash, LoaderCircle, MessageCircleQuestion } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { activityItem, groupItems } from "../item-groups.ts";
import { itemLatestSummary, itemTimestamp, useItemMarks, useListMarks } from "../item-updates.ts";
import { cleanSummary } from "../items-format.ts";
import { messagePreview } from "../message-preview.ts";
import { useLongPress } from "../use-long-press.ts";
import { activityIcon, activityPreview, activityState } from "./activity-item.ts";

type Actions = { openItem: (item: ItemSummary) => void; name: (id: string) => string | undefined };
export type PendingAction = { entry: BotStatusEntry; title: string; label: string; open: () => void };

const sections = [
	["waiting_user", "tasks.activityNeedsYou"],
	["running", "tasks.itemStateRunning"],
	["paused", "tasks.itemStatePaused"],
	["ended", "tasks.planEnded"],
] as const;
type Section = (typeof sections)[number][0];
type Row = { key: string; at: string; body: ReactNode };

// Only reading position survives navigation back from a task, never the records.
const positions = new Map<string, { top: number; collapsed: Section[] }>();

function scrollParent(element: HTMLElement | null) {
	let node = element?.parentElement;
	while (node && !node.classList.contains("overflow-y-auto")) node = node.parentElement;
	return node;
}

export function ItemGroups({
	items,
	botId,
	openItem,
	name,
	actions = [],
}: Actions & { items: ItemSummary[]; botId: string; actions?: PendingAction[] }) {
	const { t } = useTranslation();
	const marks = useListMarks(items);
	const root = useRef<HTMLDivElement>(null);
	const id = useId();
	const [collapsed, setCollapsed] = useState<Section[]>(() => positions.get(botId)?.collapsed ?? []);
	useLayoutEffect(() => {
		const parent = scrollParent(root.current);
		const position = positions.get(botId);
		if (parent && position) {
			parent.scrollTop = position.top;
			positions.delete(botId);
		}
	}, [botId]);
	const remember = () => {
		const parent = scrollParent(root.current);
		if (parent) positions.set(botId, { top: parent.scrollTop, collapsed });
	};
	const rows: Record<Section, Row[]> = { waiting_user: [], running: [], paused: [], ended: [] };
	for (const group of groupItems(items, marks)) {
		const { item, section, marked, pending } = activityItem(group);
		rows[section].push({
			key: JSON.stringify([item.botMemberId, item.source, item.id]),
			at: group.updatedAt,
			body: (
				<TaskRow
					item={item}
					marked={marked}
					pending={pending}
					name={name}
					openItem={(selected) => {
						remember();
						openItem(selected);
					}}
				/>
			),
		});
	}
	for (const { entry, title, label, open } of actions) {
		rows.waiting_user.push({
			key: JSON.stringify(["pending", entry.botId, entry.kind, entry.id]),
			at: entry.at,
			body: (
				<ActivityButton
					heading={title}
					iconId={activityIcon(entry)}
					attention
					description={name(entry.botId)}
					onClick={() => {
						remember();
						open();
					}}
				>
					<StatusLine
						state="waiting_user"
						label={label}
						at={entry.at}
						event={entry.kind === "visit" ? "tasks.itemUpdatedAt" : "tasks.requestedAt"}
					/>
				</ActivityButton>
			),
		});
	}
	if (actions.length) rows.waiting_user.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
	return (
		<div ref={root} className="min-w-0">
			{sections.map(([key, label]) => {
				const lines = rows[key];
				if (!lines.length) return null;
				const expanded = !collapsed.includes(key);
				const panel = id + key;
				return (
					<section
						key={key}
						className="border-t border-[var(--color-border-subtle)] py-[var(--spacing-1)] first:border-0 first:pt-0"
					>
						<h3>
							<Disclosure
								variant="section"
								label={t(label)}
								summary={lines.length}
								expanded={expanded}
								controls={panel}
								onToggle={() => setCollapsed(expanded ? [...collapsed, key] : collapsed.filter((k) => k !== key))}
							/>
						</h3>
						{expanded && (
							<ul
								id={panel}
								aria-label={t(label)}
								className={cn(
									"min-w-0 list-none motion-safe:animate-fade-in",
									key === "waiting_user" && "space-y-[var(--spacing-2)] pb-[var(--spacing-2)]",
								)}
							>
								{lines.map((row) => (
									<li
										key={row.key}
										className={cn(
											"relative min-w-0",
											key !== "waiting_user" &&
												"before:absolute before:end-0 before:start-14 before:top-0 before:h-px before:bg-[var(--color-border-subtle)] first:before:hidden",
										)}
									>
										{row.body}
									</li>
								))}
							</ul>
						)}
					</section>
				);
			})}
		</div>
	);
}

const statusIcons = {
	waiting_user: [MessageCircleQuestion, "text-[var(--color-warning)]"],
	running: [LoaderCircle, "text-[var(--color-accent-text)]"],
	paused: [CirclePause, "text-[var(--color-text-secondary)]"],
	completed: [CircleCheck, "text-[var(--color-success)]"],
	failed: [CircleAlert, "text-[var(--color-danger)]"],
	cancelled: [CircleSlash, "text-[var(--color-text-secondary)]"],
} as const;

function StatusLine({
	state,
	label,
	at,
	event,
}: {
	state: ItemSummary["state"];
	label: string;
	at: string;
	event: ReturnType<typeof itemTimestamp>["label"] | "tasks.requestedAt";
}) {
	const { t, i18n } = useTranslation();
	const [Icon, tone] = statusIcons[state];
	const instant = new Date(at);
	const stamp =
		Number.isFinite(instant.getTime()) &&
		instant.toLocaleString(i18n.language, {
			year: "numeric",
			month: "long",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
	return (
		<span className="mt-[var(--spacing-hair)] flex flex-wrap items-center gap-x-[var(--spacing-2)] gap-y-[var(--spacing-hair)] text-micro text-[var(--color-text-secondary)]">
			<span className={cn("inline-flex items-center gap-[var(--spacing-1)] font-medium", tone)}>
				<Icon size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} aria-hidden />
				{label}
			</span>
			{stamp && (
				<time dateTime={at} className="tabular-nums">
					{t(event, { at: stamp })}
				</time>
			)}
		</span>
	);
}

export function ActivityMeta({ item }: { item: ItemSummary }) {
	const { t } = useTranslation();
	const status = activityState(item);
	const { at, label } = itemTimestamp(item);
	return <StatusLine state={item.state} label={status ? t(status) : ""} at={at} event={label} />;
}

function ActivityButton({
	heading,
	description,
	iconId,
	attention,
	children,
	...props
}: {
	heading: string;
	description: string | undefined;
	iconId: TaskIconId;
	attention: boolean;
	children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
	return (
		<button
			type="button"
			{...props}
			className={cn(
				"flex w-full min-w-0 cursor-pointer items-start gap-[var(--spacing-3)] py-[var(--spacing-3)] text-start select-none [-webkit-touch-callout:none] hover:opacity-80",
				attention
					? "rounded-[var(--radius-card)] bg-[var(--color-warning-subtle)] px-[var(--spacing-3)]"
					: "in-[li:first-child]:pt-[var(--spacing-1)]",
			)}
		>
			<span
				className={cn(
					"mt-[var(--spacing-hair)] grid size-11 shrink-0 place-items-center rounded-[var(--radius-control)]",
					attention ? "bg-[color-mix(in_srgb,var(--color-warning)_9%,transparent)]" : "bg-[var(--color-bg-subtle)]",
				)}
			>
				<TaskIcon title={heading} iconId={iconId} variant="soft" />
			</span>
			<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-hair)]">
				<span className={cn("text-body font-semibold", attention ? "line-clamp-2 wrap-anywhere" : "truncate")}>
					{heading}
				</span>
				{description && (
					<span className="line-clamp-2 text-caption text-[var(--color-text-secondary)] wrap-anywhere">
						{description}
					</span>
				)}
				{children}
			</span>
		</button>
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
	const latest = itemLatestSummary(item, i18n.resolvedLanguage ?? i18n.language);
	const summary = cleanSummary(activityPreview(latest || (item.state !== "running" && item.result) || ""), 120);
	const description = [
		pending ? t("tasks.activityUnfinished", { count: pending }) : null,
		marked ? t("tasks.activityManual") : null,
		name(item.botMemberId),
		summary && summary !== "…" && summary !== title && summary !== item.title ? summary : null,
	]
		.filter(Boolean)
		.join(" · ");
	const marks = useItemMarks(item);
	const [menu, setMenu] = useState(false);
	const interactive = marked || (item.state !== "completed" && item.state !== "cancelled");
	const { handlers } = useLongPress(interactive ? () => setMenu(true) : undefined);
	return (
		<>
			<ActivityButton
				heading={title}
				title={activityPreview(originalTitle)}
				description={description}
				attention={!marked && item.state === "waiting_user"}
				iconId={activityIcon(item)}
				{...handlers}
				onClick={() => openItem({ ...item, title: originalTitle })}
				aria-keyshortcuts={interactive ? "Shift+F10" : undefined}
			>
				<ActivityMeta item={item} />
			</ActivityButton>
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
		</>
	);
}
