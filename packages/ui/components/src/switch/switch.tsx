import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "../cn.ts";

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role" | "children"> {
	ref?: Ref<HTMLInputElement>;
	/** Saving: blocks input and says so to assistive technology. */
	busy?: boolean;
}

/**
 * An on/off control for a setting or the enabled state of a draft item. A real checkbox
 * carries the live state (including uncontrolled changes), so a wrapping `<label>` or an
 * `aria-label` names it. Track 40×24, knob 16, accent when on.
 */
export function Switch({ ref, busy = false, disabled, checked, className, ...props }: SwitchProps) {
	return (
		<span
			className={cn(
				"relative inline-flex shrink-0 rounded-[var(--radius-full)]",
				"has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--color-accent)]",
				className,
			)}
		>
			<input
				{...props}
				ref={ref}
				type="checkbox"
				role="switch"
				checked={checked}
				aria-checked={checked}
				disabled={disabled || busy}
				aria-busy={busy || undefined}
				className={cn(
					"peer h-[var(--spacing-6)] w-[var(--spacing-10)] cursor-pointer appearance-none rounded-[var(--radius-full)] bg-[var(--color-border-control)]",
					"relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:inset-y-[min(0px,calc((100%_-_var(--hit-target))/2))]",
					"transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] checked:bg-[var(--color-accent)]",
					"enabled:hover:bg-[var(--color-border-control-hover)] enabled:checked:hover:bg-[var(--color-accent-hover)]",
					"disabled:cursor-not-allowed disabled:opacity-[var(--opacity-disabled)]",
				)}
			/>
			<span
				aria-hidden
				className={cn(
					"pointer-events-none absolute top-[var(--spacing-1)] left-[var(--spacing-1)] size-[var(--spacing-4)] rounded-[var(--radius-full)] bg-[var(--color-switch-thumb)] peer-checked:bg-[var(--color-on-accent)] shadow-[var(--shadow-xs)]",
					"transition-[translate,background-color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] peer-checked:translate-x-[var(--spacing-4)]",
				)}
			/>
		</span>
	);
}
