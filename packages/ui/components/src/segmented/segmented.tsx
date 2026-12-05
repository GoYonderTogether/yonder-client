import type { KeyboardEvent, ReactNode } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";

export interface SegmentOption {
	value: string;
	label: ReactNode;
	disabled?: boolean;
}

export interface SegmentedProps {
	"aria-label": string;
	options: readonly SegmentOption[];
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
	/** One capsule shape. `sm` (default): a 28px inline capsule. `lg`: a 36px full-width capsule, the
	 * list header style on every layout. Both keep a 44px hit target through the invisible padding. */
	size?: "sm" | "lg";
	className?: string;
	/** Inset raised segment and rules between adjacent unselected segments. */
	raised?: boolean;
}

/** A single-choice group with roving focus and arrow-key selection. */
export function Segmented({
	options,
	value,
	onChange,
	disabled = false,
	size = "sm",
	className,
	raised = false,
	...props
}: SegmentedProps) {
	const large = size === "lg";
	const name = useId();
	const enabled = options.filter((option) => !option.disabled);
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (disabled || enabled.length === 0) return;
		const current = Math.max(
			0,
			enabled.findIndex((option) => option.value === value),
		);
		let next: number;
		switch (event.key) {
			case "ArrowRight":
			case "ArrowDown":
				next = (current + 1) % enabled.length;
				break;
			case "ArrowLeft":
			case "ArrowUp":
				next = (current + enabled.length - 1) % enabled.length;
				break;
			case "Home":
				next = 0;
				break;
			case "End":
				next = enabled.length - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		const selected = enabled[next];
		if (!selected) return;
		onChange(selected.value);
		event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="radio"]:not(:disabled)')[next]?.focus();
	};
	return (
		<div
			{...props}
			role="radiogroup"
			aria-disabled={disabled || undefined}
			onKeyDown={onKeyDown}
			className={cn(
				"items-stretch gap-[var(--spacing-hair)] rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] p-[var(--spacing-hair)]",
				large ? "flex h-[var(--segmented-lg)] w-full" : "inline-flex h-[var(--segmented-sm)]",
				className,
			)}
		>
			{options.map((option, index) => (
				<label
					key={option.value}
					className={cn(
						"relative inline-flex cursor-pointer items-stretch text-[var(--color-text-secondary)] transition-[transform,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
						"rounded-[var(--radius-full)]",
						large ? "flex-1 text-body" : "text-caption",
						!disabled && !option.disabled && "hover:text-[var(--color-text-primary)] motion-safe:active:scale-[0.97]",
						(disabled || option.disabled) && "cursor-not-allowed opacity-[var(--opacity-disabled)]",
						raised &&
							index > 0 &&
							value !== option.value &&
							value !== options[index - 1]?.value &&
							"before:absolute before:-start-[var(--spacing-hair)] before:top-1/4 before:h-1/2 before:border-s before:border-[var(--color-border-subtle)]",
					)}
				>
					<input
						type="radio"
						name={name}
						value={option.value}
						checked={value === option.value}
						tabIndex={
							value === option.value ||
							(!options.some((item) => item.value === value && !item.disabled) && enabled[0]?.value === option.value)
								? 0
								: -1
						}
						disabled={disabled || option.disabled}
						onChange={() => onChange(option.value)}
						className={cn(
							"peer absolute inset-x-0 w-full opacity-0",
							large
								? "-inset-y-[calc((var(--hit-target)-var(--segmented-lg)+var(--spacing-hair)*2)/2)]"
								: "-inset-y-[calc((var(--hit-target)-var(--segmented-sm)+var(--spacing-hair)*2)/2)]",
						)}
					/>
					<span
						className={cn(
							"flex items-center px-[var(--spacing-3)] transition-colors duration-[var(--duration-fast)] peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--color-accent)] peer-focus-visible:shadow-[var(--focus-ring)]",
							"rounded-[var(--radius-full)]",
							large && "w-full justify-center",
							value === option.value &&
								(raised
									? "bg-[var(--color-bg-raised)] text-[var(--color-text-primary)] shadow-[var(--shadow-xs)]"
									: "bg-[var(--color-bg-selected)] text-[var(--color-text-primary)] shadow-[var(--shadow-xs)]"),
						)}
					>
						{typeof option.label === "string" ? (
							<span className="block max-w-[var(--width-segment-label)] truncate">{option.label}</span>
						) : (
							option.label
						)}
					</span>
				</label>
			))}
		</div>
	);
}
