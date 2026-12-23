import { Check } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from "react";
import { cn } from "../cn.ts";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> {
	children?: ReactNode;
	ref?: Ref<HTMLInputElement>;
}

/** Both list and standalone labels wrap the same focusable, form-associated control. */
export function SelectionMark({
	type,
	ref,
	disabled,
	...props
}: Omit<CheckboxProps, "children" | "className"> & {
	type: "checkbox" | "radio";
}) {
	const glyph =
		"pointer-events-none absolute opacity-0 transition-opacity duration-[var(--duration-fast)] peer-checked:opacity-100 forced-colors:hidden";
	return (
		<span className="relative inline-flex size-[var(--icon-md)] shrink-0 items-center justify-center">
			<input
				{...props}
				ref={ref}
				type={type}
				disabled={disabled}
				className={cn(
					"peer m-0 size-full appearance-none border border-[var(--color-border-control)] bg-[var(--color-bg-surface)] forced-colors:appearance-auto",
					type === "checkbox" ? "rounded-[var(--radius-xs)]" : "rounded-[var(--radius-full)]",
					"transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
					"checked:border-[var(--color-accent)] checked:bg-[var(--color-accent)]",
					"enabled:group-hover/choice:border-[var(--color-border-control-hover)] enabled:checked:group-hover/choice:border-[var(--color-accent-hover)] enabled:checked:group-hover/choice:bg-[var(--color-accent-hover)]",
					disabled ? "cursor-inherit" : "cursor-pointer",
				)}
			/>
			{type === "checkbox" ? (
				<Check
					aria-hidden
					strokeWidth="var(--icon-stroke-selected)"
					className={cn(glyph, "size-[var(--icon-sm)] text-[var(--color-on-accent)]")}
				/>
			) : (
				<span
					aria-hidden
					className={cn(glyph, "size-[var(--spacing-2)] rounded-[var(--radius-full)] bg-[var(--color-on-accent)]")}
				/>
			)}
		</span>
	);
}

export function Checkbox({ children, className, disabled, ...props }: CheckboxProps) {
	const generatedId = useId();
	const id = props.id ?? generatedId;
	return (
		<label
			htmlFor={id}
			className={cn(
				"group/choice inline-flex items-start gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]",
				// Keep the extra touch area behind the native input and any links inside the label.
				"relative pointer-coarse:isolate pointer-coarse:after:absolute pointer-coarse:after:-z-10 pointer-coarse:after:inset-[min(0px,calc((100%_-_var(--hit-target))/2))]",
				disabled ? "cursor-not-allowed opacity-[var(--opacity-disabled)]" : "cursor-pointer",
				className,
			)}
		>
			<span className="inline-flex h-[1lh] shrink-0 items-center rounded-[var(--radius-xs)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--color-accent)]">
				<SelectionMark {...props} id={id} type="checkbox" disabled={disabled} />
			</span>
			{children ? <span>{children}</span> : null}
		</label>
	);
}
