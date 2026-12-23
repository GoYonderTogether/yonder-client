import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";

export type FieldSize = "sm" | "md" | "lg";
export type InputAppearance = "boxed" | "inline";

export interface FieldProps {
	inline?: boolean | undefined;
	label: string;
	requiredMark?: boolean | undefined;
	hint?: ReactNode;
	error?: ReactNode;
	htmlFor: string;
	children: ReactNode;
	action?: ReactNode;
}

export function Field({ inline, label, hint, error, htmlFor, children, action, requiredMark }: FieldProps) {
	return (
		<div
			className={
				inline
					? "grid min-w-0 min-h-[var(--control-md)] grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-[var(--spacing-2)] [&>p]:col-start-2"
					: "flex flex-col gap-[var(--spacing-2)]"
			}
		>
			<div
				className={cn(
					"flex items-center justify-between gap-[var(--spacing-3)]",
					inline && "min-h-[var(--control-md)] self-start",
				)}
			>
				<label htmlFor={htmlFor} className="text-caption font-medium text-[var(--color-text-secondary)]">
					{label}
					{requiredMark ? (
						<span aria-hidden="true" className="ms-[var(--spacing-1)] text-[var(--color-danger)]">
							*
						</span>
					) : null}
				</label>
				{action}
			</div>
			{children}
			{hint || error ? (
				<p
					id={`${htmlFor}-hint`}
					className={cn("text-caption", error ? "text-[var(--color-danger)]" : "text-[var(--color-text-tertiary)]")}
					role={error ? "alert" : undefined}
				>
					{error ?? hint}
				</p>
			) : null}
		</div>
	);
}

export interface InputFrameProps {
	appearance?: InputAppearance | undefined;
	/** Pickers own the entire hit area, including the horizontal inset. */
	picker?: boolean;
	search?: boolean;
	multiline?: boolean;
	children: ReactNode;
	fieldSize?: FieldSize | undefined;
	invalid?: boolean | undefined;
	disabled?: boolean | undefined;
	/** For a visual cell whose real input receives focus elsewhere. */
	focused?: boolean;
	className?: string | undefined;
}

const FRAME_HEIGHTS: Record<FieldSize, string> = {
	sm: "h-[var(--control-sm)]",
	md: "h-[var(--control-md)]",
	lg: "h-[var(--control-lg)]",
};

type SurfaceState = Pick<InputFrameProps, "disabled" | "invalid" | "focused">;

const SURFACE_TRANSITION =
	"transition-[background-color,border-color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-standard)]";

// :focus-within covers both a frame with a focused child and a standalone textarea.
function boxedSurface({ disabled, invalid, focused }: SurfaceState) {
	if (disabled) {
		return "border cursor-not-allowed border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] opacity-[var(--opacity-disabled)]";
	}
	if (invalid) {
		return "border border-[var(--color-danger)] bg-[var(--color-danger-subtle)] focus-within:ring-2 focus-within:ring-[var(--color-danger)]";
	}
	return cn(
		"border bg-[var(--color-bg-surface)]",
		focused
			? "border-[var(--color-accent)] ring-2 ring-[var(--color-accent-subtle)]"
			: "border-[var(--color-border-control)] not-focus-within:hover:border-[var(--color-border-control-hover)] focus-within:border-[var(--color-accent)] focus-within:ring-2 focus-within:ring-[var(--color-accent-subtle)]",
	);
}

function inlineSurface({ disabled, invalid, focused }: SurfaceState) {
	return cn(
		"rounded-none border-0 bg-transparent px-0",
		disabled && "cursor-not-allowed opacity-[var(--opacity-disabled)]",
		invalid && "shadow-[inset_0_-1px_var(--color-danger)]",
		!disabled &&
			!invalid &&
			(focused
				? "shadow-[inset_0_-1px_var(--color-accent)]"
				: "hover:shadow-[inset_0_-1px_var(--color-border-strong)] focus-within:shadow-[inset_0_-1px_var(--color-accent)] focus-within:hover:shadow-[inset_0_-1px_var(--color-accent)]"),
	);
}

/** The shared surface and focus treatment for every single-line input. */
export function InputFrame({
	appearance = "boxed",
	picker,
	search,
	multiline,
	children,
	fieldSize = "md",
	invalid,
	disabled,
	focused = false,
	className,
}: InputFrameProps) {
	return (
		<div
			data-input-frame
			className={cn(
				"flex min-w-0 items-center gap-[var(--spacing-2)]",
				SURFACE_TRANSITION,
				multiline ? "h-auto min-h-[var(--control-md)]" : FRAME_HEIGHTS[fieldSize],
				appearance === "inline"
					? inlineSurface({ disabled, invalid, focused })
					: cn(
							boxedSurface({ disabled, invalid, focused }),
							search
								? "rounded-[var(--radius-full)]"
								: fieldSize === "sm"
									? "rounded-[var(--radius-control-sm)]"
									: "rounded-[var(--radius-control)]",
							!picker && "px-[var(--spacing-4)]",
						),
				className,
			)}
		>
			{children}
		</div>
	);
}

export const INPUT_CLASS =
	"min-w-0 w-full flex-1 bg-transparent text-body text-[var(--color-text-primary)] outline-none focus-visible:outline-none placeholder:text-[var(--color-text-tertiary)] disabled:cursor-not-allowed";

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
	appearance?: InputAppearance | undefined;
	invalid?: boolean;
	fieldSize?: FieldSize;
	leading?: ReactNode;
	trailing?: ReactNode;
}

/** Backwards-compatible unlabelled field, for callers that provide a Field wrapper. */
export function TextInput({
	appearance,
	invalid = false,
	leading,
	trailing,
	className,
	id,
	fieldSize,
	disabled,
	...rest
}: TextInputProps) {
	const generated = useId();
	const inputId = id ?? generated;
	return (
		<InputFrame
			appearance={appearance}
			search={rest.type === "search"}
			invalid={invalid}
			disabled={disabled}
			fieldSize={fieldSize}
			className={className}
		>
			{leading}
			<input
				id={inputId}
				aria-invalid={invalid || undefined}
				aria-describedby={invalid ? `${inputId}-hint` : undefined}
				disabled={disabled}
				className={INPUT_CLASS}
				{...rest}
			/>
			{trailing}
		</InputFrame>
	);
}

export interface TextFieldProps extends TextInputProps {
	inline?: boolean;
	label: string;
	requiredMark?: boolean | undefined;
	hint?: ReactNode;
	error?: ReactNode;
	action?: ReactNode;
}

export function TextField({
	inline,
	appearance: propAppearance,
	label,
	requiredMark,
	hint,
	error,
	action,
	id,
	invalid,
	"aria-describedby": describedBy,
	...rest
}: TextFieldProps) {
	const generated = useId();
	const inputId = id ?? generated;
	const appearance = inline ? "inline" : (propAppearance ?? "boxed");
	return (
		<Field
			inline={inline}
			label={label}
			hint={hint}
			error={error}
			action={action}
			htmlFor={inputId}
			requiredMark={requiredMark ?? rest.required}
		>
			<TextInput
				appearance={appearance}
				id={inputId}
				invalid={invalid || Boolean(error)}
				aria-describedby={describedBy ?? (hint || error ? `${inputId}-hint` : undefined)}
				{...rest}
			/>
		</Field>
	);
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
	appearance?: InputAppearance | undefined;
	invalid?: boolean;
}

export interface TextAreaFieldProps extends Omit<TextAreaProps, "maxLength"> {
	label: string;
	requiredMark?: boolean;
	hint?: ReactNode;
	error?: ReactNode;
	/** The most this field accepts; shown as `n / max` beside the label while it is used. */
	maxLength?: number;
	action?: ReactNode;
	id?: string;
}

/**
 * A multi-line field with a label and a live `n / max` count. A note is prose, so it gets a textarea
 * and its own remaining room rather than a one-line box that silently cuts what was pasted.
 */
export function TextAreaField({
	label,
	requiredMark,
	hint,
	error,
	maxLength,
	action,
	id,
	invalid,
	value,
	...rest
}: TextAreaFieldProps) {
	const generated = useId();
	const areaId = id ?? generated;
	const used = typeof value === "string" ? value.length : 0;
	return (
		<Field
			label={label}
			hint={hint}
			error={error}
			requiredMark={requiredMark}
			htmlFor={areaId}
			action={
				maxLength === undefined ? (
					action
				) : (
					<span className="flex items-center gap-[var(--spacing-2)]">
						{action}
						<span
							aria-live="polite"
							className={cn(
								"text-caption tabular-nums",
								used > maxLength ? "text-[var(--color-danger)]" : "text-[var(--color-text-tertiary)]",
							)}
						>
							{used} / {maxLength}
						</span>
					</span>
				)
			}
		>
			<TextArea
				id={areaId}
				invalid={invalid || Boolean(error)}
				maxLength={maxLength}
				value={value}
				aria-describedby={hint || error ? `${areaId}-hint` : undefined}
				{...rest}
			/>
		</Field>
	);
}

export function TextArea({ appearance = "boxed", invalid = false, disabled, className, id, ...rest }: TextAreaProps) {
	const generated = useId();
	const areaId = id ?? generated;
	return (
		<textarea
			id={areaId}
			aria-invalid={invalid || undefined}
			disabled={disabled}
			className={cn(
				"w-full text-body text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)]",
				SURFACE_TRANSITION,
				appearance === "inline"
					? cn(
							"min-h-[var(--control-md)] max-h-[calc(8*var(--text-body--line-height))] resize-none field-sizing-content py-[calc((var(--control-md)-var(--text-body--line-height))/2)] outline-none",
							inlineSurface({ disabled, invalid }),
						)
					: cn(
							"min-h-[calc(4*var(--text-body--line-height))] resize-y rounded-[var(--radius-control)] px-[var(--spacing-4)] py-[var(--spacing-3)]",
							boxedSurface({ disabled, invalid }),
						),
				className,
			)}
			{...rest}
		/>
	);
}
