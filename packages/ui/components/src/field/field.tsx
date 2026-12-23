import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";

export type FieldSize = "sm" | "md" | "lg";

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
			<div className="flex items-center justify-between gap-[var(--spacing-3)]">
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
	/** Pickers own the entire hit area, including the horizontal inset. */
	picker?: boolean;
	multiline?: boolean;
	children: ReactNode;
	fieldSize?: FieldSize | undefined;
	invalid?: boolean | undefined;
	disabled?: boolean | undefined;
	/** For a visual cell whose real input receives focus elsewhere. */
	focused?: boolean;
	className?: string | undefined;
}

const FRAME_SIZES: Record<FieldSize, string> = {
	sm: "h-[var(--control-sm)] rounded-[var(--radius-control-sm)]",
	md: "h-[var(--control-md)] rounded-[var(--radius-control)]",
	lg: "h-[var(--control-lg)] rounded-[var(--radius-control)]",
};

/** The shared surface and focus treatment for every single-line input. */
export function InputFrame({
	picker,
	multiline,
	children,
	fieldSize = "md",
	invalid,
	disabled,
	focused,
	className,
}: InputFrameProps) {
	return (
		<div
			data-input-frame
			className={cn(
				"flex min-w-0 items-center gap-[var(--spacing-2)] border",
				!picker && "px-[var(--spacing-4)]",
				"transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
				!disabled &&
					!invalid &&
					"border-[var(--color-border-control)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-control-hover)] focus-within:border-[var(--color-accent)] focus-within:outline-1 focus-within:outline-offset-[-1px] focus-within:outline-[var(--color-accent)]",
				focused &&
					!disabled &&
					!invalid &&
					"border-[var(--color-accent)] outline-1 outline-offset-[-1px] outline-[var(--color-accent)]",
				invalid &&
					"border-[var(--color-danger)] bg-[var(--color-danger-subtle)] focus-within:border-[var(--color-danger)] focus-within:outline-1 focus-within:outline-offset-[-1px] focus-within:outline-[var(--color-danger)]",
				disabled &&
					"cursor-not-allowed border-[var(--color-border-default)] bg-[var(--color-bg-subtle)] opacity-[var(--opacity-disabled)]",
				FRAME_SIZES[fieldSize],
				multiline && "h-auto! min-h-[var(--control-md)]",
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
	invalid?: boolean;
	fieldSize?: FieldSize;
	leading?: ReactNode;
	trailing?: ReactNode;
}

/** Backwards-compatible unlabelled field, for callers that provide a Field wrapper. */
export function TextInput({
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
		<InputFrame invalid={invalid} disabled={disabled} fieldSize={fieldSize} className={className}>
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
	className,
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
				className={cn(
					inline &&
						"rounded-none! border-0! bg-transparent! px-0! focus-within:outline-none! focus-within:shadow-[inset_0_-1px_var(--color-accent)]",
					className,
				)}
				id={inputId}
				invalid={invalid || Boolean(error)}
				aria-describedby={describedBy ?? (hint || error ? `${inputId}-hint` : undefined)}
				{...rest}
			/>
		</Field>
	);
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
	invalid?: boolean;
}

export interface TextAreaFieldProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "maxLength"> {
	label: string;
	requiredMark?: boolean;
	hint?: ReactNode;
	error?: ReactNode;
	/** The most this field accepts; shown as `n / max` beside the label while it is used. */
	maxLength?: number;
	action?: ReactNode;
	id?: string;
	invalid?: boolean;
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

export function TextArea({ invalid = false, className, id, ...rest }: TextAreaProps) {
	const generated = useId();
	const areaId = id ?? generated;
	return (
		<textarea
			id={areaId}
			aria-invalid={invalid || undefined}
			aria-describedby={`${areaId}-hint`}
			className={cn(
				"min-h-[calc(4*var(--text-body--line-height))] w-full resize-y rounded-[var(--radius-control)] border",
				"px-[var(--spacing-4)] py-[var(--spacing-3)] text-body text-[var(--color-text-primary)] outline-none placeholder:text-[var(--color-text-tertiary)]",
				"transition-colors duration-[var(--duration-fast)] focus-visible:outline-none",
				invalid
					? "border-[var(--color-danger)] bg-[var(--color-danger-subtle)] focus:border-[var(--color-danger)] focus:outline-1 focus:outline-offset-[-1px] focus:outline-[var(--color-danger)]"
					: "border-[var(--color-border-control)] bg-[var(--color-bg-surface)] hover:border-[var(--color-border-control-hover)] focus:border-[var(--color-accent)] focus:outline-1 focus:outline-offset-[-1px] focus:outline-[var(--color-accent)]",
				"disabled:cursor-not-allowed disabled:border-[var(--color-border-default)] disabled:bg-[var(--color-bg-subtle)] disabled:opacity-[var(--opacity-disabled)]",
				className,
			)}
			{...rest}
		/>
	);
}
