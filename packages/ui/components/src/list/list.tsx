import { Check, ChevronRight } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";
import { Switch } from "../switch/switch.tsx";
import { type RowAction, RowActionItem } from "./row-action-item.tsx";

/**
 * Settings sections (docs/settings-forms.md): a semibold title, a solid hairline under it, rows
 * split by dashed lines, the footer explaining the whole section. A section is a card, so its fill
 * follows the surface under it — grey on a white page, white on a grey column — and sections stand
 * apart by the gap between cards. A section that follows another one adds a top margin on top of
 * its column's gap, so two sections always stand at least 32px apart whatever column they sit in.
 */
const SECTION = "flex min-w-0 flex-col gap-[var(--spacing-2)] [section+&]:mt-[var(--spacing-4)]";
/** The group's name above its card, the way a grouped list labels a block (iOS, WeChat). */
const SECTION_TITLE = "px-[var(--spacing-2)] text-caption font-medium text-[var(--color-text-tertiary)]";
const SECTION_FOOTER = "px-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]";
/** The dashed line between rows; `last:` drops it after the final row. */
const ROW_LINE = "border-b border-dashed border-[var(--color-border)] last:border-b-0";

export function ListGroup({
	title,
	footer,
	children,
	className,
	separate = false,
	appearance = "card",
}: {
	title?: ReactNode;
	footer?: ReactNode;
	children: ReactNode;
	className?: string;
	separate?: boolean;
	/** Plain groups sit directly on an enclosing surface instead of stacking another card. */
	appearance?: "card" | "plain";
	/** @deprecated Ignored: every section is a card. Kept until the last caller drops it. */
	variant?: "settings" | "card";
}) {
	return (
		<section data-list-group className={cn(SECTION, className)}>
			{title ? <h2 className={SECTION_TITLE}>{title}</h2> : null}
			<ul
				data-list-separate={separate && appearance === "card" ? "" : undefined}
				className={cn(
					"flex flex-col",
					!(separate && appearance === "card") && "overflow-hidden rounded-[var(--radius-card)]",
					appearance === "plain" && "[&>li]:border-0",
					appearance === "card" &&
						(separate
							? "gap-[var(--spacing-3)] [&>li]:rounded-[var(--radius-card)] [&>li]:border-0 [&>li]:bg-[var(--color-bg-card)]"
							: "bg-[var(--color-bg-card)]"),
				)}
			>
				{children}
			</ul>
			{footer ? <p className={SECTION_FOOTER}>{footer}</p> : null}
		</section>
	);
}

/** A section of form fields: the same title, rule and footer as a list section, with free content. */
export function FormSection({
	title,
	footer,
	children,
	className,
}: {
	title?: ReactNode;
	footer?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section data-form-section className={cn(SECTION, className)}>
			{title ? <h2 className={SECTION_TITLE}>{title}</h2> : null}
			<div className="flex flex-col gap-[var(--spacing-4)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)]">
				{children}
			</div>
			{footer ? <p className={SECTION_FOOTER}>{footer}</p> : null}
		</section>
	);
}

export interface ListRowProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
	/** An avatar or an icon tile. */
	leading?: ReactNode;
	title: ReactNode;
	wrapTitle?: boolean;
	subtitle?: ReactNode;
	/** Right side: a value, a time, a badge. */
	trailing?: ReactNode;
	/** Separate interactive control beside the row button. */
	endAction?: ReactNode;
	/** Shows a chevron: this row opens another screen. */
	chevron?: boolean;
	selected?: boolean;
	/** `danger` for delete and sign out; `accent` for a row that runs an action (connect). */
	tone?: "default" | "danger" | "accent";
	actions?: readonly RowAction[] | undefined;
}

const ROW_BODY =
	"flex min-h-[var(--row-height)] w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-control-sm)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-start";

export function ListRow({
	leading,
	title,
	wrapTitle = false,
	subtitle,
	trailing,
	endAction,
	chevron = false,
	selected = false,
	tone = "default",
	actions,
	className,
	type = "button",
	...rest
}: ListRowProps) {
	const button = (
		<button
			data-list-row
			type={type}
			aria-current={selected ? "true" : undefined}
			className={cn(
				ROW_BODY,
				Boolean(endAction) && "min-w-0 flex-1",
				"transition-colors duration-[var(--duration-fast)]",
				"disabled:cursor-default",
				!endAction && "enabled:hover:bg-[var(--color-bg-hover)] enabled:active:bg-[var(--color-bg-active)]",
				"focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]",
				!endAction &&
					selected &&
					"bg-[var(--color-bg-selected)] aria-[current=true]:enabled:hover:bg-[var(--color-bg-selected)]",
				className,
			)}
			{...rest}
		>
			{leading ? <span className="icons-sm flex shrink-0 items-center">{leading}</span> : null}
			<span data-list-copy className="flex min-w-0 flex-1 flex-col">
				<span
					className={cn(
						"text-body",
						!wrapTitle && "truncate",
						tone === "danger"
							? "text-[var(--color-danger)]"
							: tone === "accent"
								? "text-[var(--color-accent-text)]"
								: "text-[var(--color-text-primary)]",
					)}
				>
					{title}
				</span>
				{subtitle ? <span className="truncate text-caption text-[var(--color-text-tertiary)]">{subtitle}</span> : null}
			</span>
			{trailing ? (
				<span
					data-list-trailing
					className="icons-sm max-w-[55%] shrink-0 truncate text-body text-[var(--color-text-tertiary)]"
				>
					{trailing}
				</span>
			) : null}
			{chevron ? (
				<ChevronRight aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-tertiary)]" />
			) : null}
		</button>
	);
	return (
		<RowActionItem
			actions={actions}
			endAction={endAction}
			className={cn(
				ROW_LINE,
				Boolean(endAction) && "flex items-center pe-[var(--spacing-3)]",
				Boolean(endAction) && selected && "bg-[var(--color-bg-selected)]!",
				Boolean(endAction) &&
					!selected &&
					"has-[[data-list-row]:enabled:hover]:bg-[var(--color-bg-hover)]! has-[[data-list-row]:enabled:active]:bg-[var(--color-bg-active)]!",
			)}
		>
			{button}
		</RowActionItem>
	);
}

/** A row that only shows a value (a status, a connected account); nothing happens on tap. */
export function ListValue({
	title,
	value,
	tone = "default",
}: {
	title: string;
	value: ReactNode;
	tone?: "default" | "success" | "danger";
}) {
	return (
		<li className={ROW_LINE}>
			<div data-list-row className={ROW_BODY}>
				<span data-list-title className="min-w-0 flex-1 truncate text-body text-[var(--color-text-primary)]">
					{title}
				</span>
				<span
					className={cn(
						"max-w-[60%] shrink-0 truncate text-body",
						tone === "success"
							? "text-[var(--color-success)]"
							: tone === "danger"
								? "text-[var(--color-danger)]"
								: "text-[var(--color-text-tertiary)]",
					)}
				>
					{value}
				</span>
			</div>
		</li>
	);
}

/**
 * The end of an edit form: one primary button (docs/settings-forms.md). Full width on a phone-sized
 * column, right-aligned on a desktop one; there is no Cancel because back cancels.
 */
export function FormFooter({ children }: { children: ReactNode }) {
	return (
		<div className="flex flex-col gap-[var(--spacing-2)] pt-[var(--spacing-2)] sm:flex-row sm:items-center sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
			{children}
		</div>
	);
}

/** A setting that is on or off. The whole row is the control; it saves the moment it changes. */
export function ListSwitch({
	leading,
	title,
	subtitle,
	checked,
	onChange,
	busy = false,
	disabled = false,
	error,
}: {
	leading?: ReactNode;
	title: string;
	subtitle?: ReactNode;
	checked: boolean;
	onChange: (value: boolean) => void;
	busy?: boolean;
	disabled?: boolean;
	/** Why the last change did not save; shown under the row. */
	error?: ReactNode;
}) {
	const id = useId();
	return (
		<li className={ROW_LINE}>
			<label
				data-list-row
				htmlFor={id}
				className={cn(
					ROW_BODY,
					"cursor-pointer hover:bg-[var(--color-bg-hover)]",
					(disabled || busy) && "cursor-default hover:bg-transparent",
				)}
			>
				{leading}
				<span data-list-copy className="flex min-w-0 flex-1 flex-col">
					<span className="text-body text-[var(--color-text-primary)]">{title}</span>
					{subtitle ? <span className="text-caption text-[var(--color-text-tertiary)]">{subtitle}</span> : null}
				</span>
				<Switch
					id={id}
					checked={checked}
					disabled={disabled}
					busy={busy}
					onChange={(event) => onChange(event.target.checked)}
				/>
			</label>
			{error ? (
				<p role="alert" className="px-[var(--spacing-1)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
		</li>
	);
}

/** A radio or checkbox row with a check mark for selection. */
export function ListOption({
	name,
	value,
	checked,
	onSelect,
	leading,
	title,
	subtitle,
	trailing,
	type = "radio",
	disabled = false,
}: {
	/** The radio group's name, shared by every option of one question. */
	name: string;
	value: string;
	checked: boolean;
	onSelect: () => void;
	leading?: ReactNode;
	title: string;
	subtitle?: ReactNode;
	trailing?: ReactNode;
	type?: "radio" | "checkbox";
	disabled?: boolean;
}) {
	const id = useId();
	const description =
		[subtitle ? `${id}-subtitle` : undefined, trailing ? `${id}-trailing` : undefined].filter(Boolean).join(" ") ||
		undefined;
	return (
		<li className={ROW_LINE}>
			<label
				data-list-row
				className={cn(ROW_BODY, "cursor-pointer hover:bg-[var(--color-bg-hover)]", disabled && "cursor-default")}
			>
				{leading ? <span className="icons-sm flex shrink-0 items-center">{leading}</span> : null}
				<span data-list-copy className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-body text-[var(--color-text-primary)]">{title}</span>
					{subtitle ? (
						<span id={`${id}-subtitle`} className="truncate text-caption text-[var(--color-text-tertiary)]">
							{subtitle}
						</span>
					) : null}
				</span>
				{trailing ? (
					<span id={`${id}-trailing`} className="icons-sm shrink-0 text-caption text-[var(--color-text-tertiary)]">
						{trailing}
					</span>
				) : null}
				<span className="relative flex size-[var(--spacing-6)] shrink-0 items-center justify-center">
					<input
						type={type}
						name={name}
						value={value}
						aria-label={title}
						aria-describedby={description}
						checked={checked}
						disabled={disabled}
						onChange={onSelect}
						className={cn(
							"peer absolute inset-0 m-0 cursor-pointer appearance-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] disabled:cursor-default",
							type === "checkbox"
								? "inset-0.5 rounded-[var(--radius-xs)] border border-[var(--color-border-strong)]"
								: "rounded-[var(--radius-full)]",
						)}
					/>
					<Check
						aria-hidden="true"
						className="pointer-events-none size-[var(--icon-md)] stroke-[length:var(--icon-stroke-selected)] text-[var(--color-accent)] opacity-0 peer-checked:opacity-100"
					/>
				</span>
			</label>
		</li>
	);
}

/** A rounded tile behind an icon; with a `tone` (a --color-* token name) it is a solid colour tile with a light glyph. */
export function IconTile({ children, tone }: { children: ReactNode; tone?: string | undefined }) {
	return (
		<span
			aria-hidden
			className={cn(
				"icons-md flex size-[var(--control-sm)] shrink-0 items-center justify-center rounded-[var(--radius-control-sm)]",
				tone ? "text-[var(--color-on-accent)]" : "bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]",
			)}
			style={tone ? { backgroundColor: `var(--color-${tone})` } : undefined}
		>
			{children}
		</span>
	);
}
