import { Check } from "lucide-react";
import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../cn.ts";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> {
	children?: ReactNode;
	ref?: Ref<HTMLInputElement>;
}

/** The real input carries the state, accessible name, and focus. */
export function Checkbox({ children, className, disabled, ref, ...props }: CheckboxProps) {
	return (
		<label
			className={cn(
				"inline-flex items-start gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]",
				disabled && "opacity-[var(--opacity-disabled)]",
				className,
			)}
		>
			<span className="relative flex size-[var(--icon-md)] shrink-0 items-center justify-center">
				<input
					{...props}
					ref={ref}
					type="checkbox"
					disabled={disabled}
					className="peer size-full appearance-none rounded-[var(--radius-xs)] border-2 border-[var(--color-text-tertiary)] bg-[var(--color-bg-subtle)] checked:border-[var(--color-text-primary)] checked:bg-[var(--color-bg-selected)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-not-allowed"
				/>
				<Check
					aria-hidden
					strokeWidth="var(--icon-stroke-selected)"
					className="pointer-events-none absolute size-[var(--icon-sm)] text-[var(--color-text-primary)] opacity-0 peer-checked:opacity-100"
				/>
			</span>
			{children ? <span>{children}</span> : null}
		</label>
	);
}
