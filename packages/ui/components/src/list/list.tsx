import { ChevronRight } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useId } from "react";
import { InlineCard } from "../card/card.tsx";
import { SelectionMark } from "../checkbox/checkbox.tsx";
import { cn } from "../cn.ts";
import { Switch } from "../switch/switch.tsx";
import { type RowAction, RowActionItem } from "./row-action-item.tsx";

/** ListGroup owns the card and dividers, including for custom rows such as drag handles. */
const SECTION = "flex min-w-0 flex-col gap-[var(--spacing-2)] [section+&]:mt-[var(--spacing-4)]";
const SECTION_TITLE = "px-[var(--spacing-4)] text-caption font-medium text-[var(--color-text-secondary)]";
const SECTION_FOOTER = "px-[var(--spacing-4)] text-caption text-[var(--color-text-tertiary)]";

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
	/** @deprecated Ignored: use appearance for the surface. Kept until the last caller drops it. */
	variant?: "settings" | "card";
}) {
	return (
		<section data-list-group className={cn(SECTION, className)}>
			{title ? <h2 className={SECTION_TITLE}>{title}</h2> : null}
			<ul
				data-list-separate={separate && appearance === "card" ? "" : undefined}
				className={cn(
					"flex flex-col",
					// Carry the clipping surface's corners through the li to the actual focus target.
					"[&>li>:is([data-list-row],button:only-child,label:only-child)]:rounded-[inherit]",
					!(separate && appearance === "card") &&
						"overflow-hidden rounded-[var(--radius-card)] [&>li:first-child]:rounded-t-[inherit] [&>li:last-child]:rounded-b-[inherit]",
					appearance === "plain" && "[&>li]:border-0",
					appearance === "card" &&
						(separate
							? "gap-[var(--spacing-3)] [&>li]:rounded-[var(--radius-card)] [&>li]:border-0 [&>li]:bg-[var(--color-bg-card)] [&>li]:overflow-hidden"
							: "bg-[var(--color-bg-card)] [&>li:not(:last-child)]:border-b [&>li:not(:last-child)]:border-solid [&>li:not(:last-child)]:border-[var(--color-border-subtle)]"),
				)}
			>
				{children}
			</ul>
			{footer ? <p className={SECTION_FOOTER}>{footer}</p> : null}
		</section>
	);
}

/** A section of form fields: the same title and footer as a list section, with free content. */
export function FormSection({
	title,
	footer,
	children,
	className,
	inline = false,
}: {
	title?: ReactNode;
	footer?: ReactNode;
	children: ReactNode;
	className?: string;
	/** Stack inline fields with inset dividers, retaining the section heading and footer. */
	inline?: boolean;
}) {
	return (
		<section data-form-section className={cn(SECTION, className)}>
			{title ? <h2 className={SECTION_TITLE}>{title}</h2> : null}
			{inline ? (
				<InlineCard>{children}</InlineCard>
			) : (
				<div className="flex flex-col gap-[var(--spacing-4)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-4)]">
					{children}
				</div>
			)}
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
	"flex min-h-[var(--row-height)] w-full items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-3)] text-start";

const ROW_COPY = "flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]";
const ROW_TITLE = "text-body font-medium";
const ROW_SUBTITLE = "text-caption text-[var(--color-text-tertiary)] [overflow-wrap:anywhere]";
const WITH_ACTION = "flex items-center pe-[var(--spacing-4)]";
const ROW_INTERACTION =
	"cursor-pointer transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] active:bg-[var(--color-bg-active)]";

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
				"enabled:cursor-pointer disabled:cursor-default",
				!endAction &&
					!selected &&
					"enabled:hover:bg-[var(--color-bg-hover)] enabled:active:bg-[var(--color-bg-active)]",
				!endAction && selected && "bg-[var(--color-bg-selected)]",
				className,
			)}
			{...rest}
		>
			{leading ? <span className="icons-sm flex shrink-0 items-center">{leading}</span> : null}
			<span data-list-copy className={ROW_COPY}>
				<span
					className={cn(
						ROW_TITLE,
						wrapTitle ? "[overflow-wrap:anywhere]" : "truncate",
						tone === "danger"
							? "text-[var(--color-danger)]"
							: tone === "accent"
								? "text-[var(--color-accent-text)]"
								: "text-[var(--color-text-primary)]",
					)}
				>
					{title}
				</span>
				{subtitle ? <span className={ROW_SUBTITLE}>{subtitle}</span> : null}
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
			className={
				endAction
					? cn(
							WITH_ACTION,
							"transition-colors duration-[var(--duration-fast)]",
							selected
								? "has-[[data-list-row][aria-current]]:bg-[var(--color-bg-selected)]"
								: "has-[[data-list-row]:enabled]:hover:bg-[var(--color-bg-hover)] has-[[data-list-row]:enabled:active]:bg-[var(--color-bg-active)]",
						)
					: undefined
			}
		>
			{button}
		</RowActionItem>
	);
}

/** A row that only shows a value (a status, a connected account); nothing happens on tap. */
export function ListValue({
	title,
	value,
	leading,
	endAction,
	tone = "default",
}: {
	title: ReactNode;
	value: ReactNode;
	leading?: ReactNode;
	endAction?: ReactNode;
	tone?: "default" | "success" | "danger";
}) {
	return (
		<li className={endAction ? WITH_ACTION : undefined}>
			<div data-list-row className={cn(ROW_BODY, Boolean(endAction) && "min-w-0 flex-1")}>
				{leading ? <span className="icons-sm flex shrink-0 items-center">{leading}</span> : null}
				<span data-list-title className={cn(ROW_TITLE, "min-w-0 flex-1 truncate text-[var(--color-text-primary)]")}>
					{title}
				</span>
				{value != null && (
					<span
						className={cn(
							"max-w-[55%] shrink-0 truncate text-body",
							tone === "success"
								? "text-[var(--color-success)]"
								: tone === "danger"
									? "text-[var(--color-danger)]"
									: "text-[var(--color-text-tertiary)]",
						)}
					>
						{value}
					</span>
				)}
			</div>
			{endAction}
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
	title: ReactNode;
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
		<li>
			<label data-list-row htmlFor={id} className={cn(ROW_BODY, disabled || busy ? "cursor-default" : ROW_INTERACTION)}>
				{leading}
				<span data-list-copy className={ROW_COPY}>
					<span className={cn(ROW_TITLE, "text-[var(--color-text-primary)]")}>{title}</span>
					{subtitle ? <span className={ROW_SUBTITLE}>{subtitle}</span> : null}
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
				<p role="alert" className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
		</li>
	);
}

/** A native radio or checkbox with the whole row as its label. */
export function ListOption({
	name,
	value,
	checked,
	onSelect,
	leading,
	title,
	titleContent,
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
	/** Optional rich display for the same title. The plain title remains the input's accessible name. */
	titleContent?: ReactNode;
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
		<li>
			<label
				data-list-row
				htmlFor={id}
				className={cn(
					ROW_BODY,
					"group/choice has-focus-visible:outline-2 has-focus-visible:outline-offset-[-2px] has-focus-visible:outline-[var(--focus-color)]",
					disabled ? "cursor-default opacity-[var(--opacity-disabled)]" : ROW_INTERACTION,
				)}
			>
				{leading ? <span className="icons-sm flex shrink-0 items-center">{leading}</span> : null}
				<span data-list-copy className={ROW_COPY}>
					<span className={cn(ROW_TITLE, "[overflow-wrap:anywhere] text-[var(--color-text-primary)]")}>
						{titleContent ?? title}
					</span>
					{subtitle ? (
						<span id={`${id}-subtitle`} className={ROW_SUBTITLE}>
							{subtitle}
						</span>
					) : null}
				</span>
				{trailing ? (
					<span
						id={`${id}-trailing`}
						className="icons-sm max-w-[45%] shrink-0 truncate text-caption text-[var(--color-text-tertiary)]"
					>
						{trailing}
					</span>
				) : null}
				<SelectionMark
					data-focus-proxy
					id={id}
					type={type}
					name={name}
					value={value}
					aria-label={title}
					aria-describedby={description}
					checked={checked}
					disabled={disabled}
					onChange={onSelect}
				/>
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
