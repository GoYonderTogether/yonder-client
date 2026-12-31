import type { KeyboardEvent, ReactNode } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";

export interface SegmentOption {
	value: string;
	label: ReactNode;
	/** A non-interactive count, kept outside the text flow so changes never move the label. */
	badge?: ReactNode;
	disabled?: boolean;
}

export interface SegmentedProps {
	"aria-label": string;
	options: readonly SegmentOption[];
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
	/** Inline, full-width, page switcher, or custom preview tiles. All keep a 44px touch target. */
	size?: "sm" | "lg" | "page" | "tiles";
	className?: string;
	/** Add rules between adjacent unselected segments. The active segment is always raised. */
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
	const tiles = size === "tiles";
	const fullWidth = size !== "sm";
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
			data-page-switcher={size === "page" || undefined}
			aria-disabled={disabled || undefined}
			onKeyDown={onKeyDown}
			className={cn(
				tiles
					? "flex gap-[var(--spacing-3)]"
					: "items-stretch gap-[var(--spacing-hair)] rounded-[var(--radius-full)] bg-[var(--color-segment-track)] p-[var(--spacing-hair)]",
				size === "page" && "flex h-[var(--control-md)] w-full",
				size === "lg" && "flex h-[var(--segmented-lg)] w-full",
				size === "sm" && "inline-flex h-[var(--segmented-sm)]",
				className,
			)}
		>
			{options.map((option, index) => (
				<label
					data-focus-frame={!tiles || undefined}
					key={option.value}
					className={cn(
						"relative inline-flex items-stretch font-medium text-[var(--color-text-secondary)] transition-[color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
						tiles ? "focus-overlay rounded-[var(--radius-control)]" : "rounded-[var(--radius-full)]",
						fullWidth ? "min-w-0 flex-1 text-body" : "text-caption",
						disabled || option.disabled
							? "cursor-not-allowed opacity-[var(--opacity-disabled)]"
							: "cursor-pointer hover:text-[var(--color-text-primary)] motion-safe:active:scale-[0.97]",
						!tiles &&
							raised &&
							index > 0 &&
							value !== option.value &&
							value !== options[index - 1]?.value &&
							"before:absolute before:-start-[var(--spacing-hair)] before:top-1/4 before:h-1/2 before:border-s before:border-[var(--color-border-subtle)]",
					)}
				>
					<input
						type="radio"
						data-focus-proxy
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
						className="absolute inset-x-0 top-1/2 m-0 h-full pointer-coarse:min-h-[var(--hit-target)] w-full -translate-y-1/2 cursor-pointer disabled:cursor-not-allowed opacity-0"
					/>
					<span
						className={cn(
							"flex items-center",
							tiles
								? "rounded-[var(--radius-control)]"
								: "rounded-[var(--radius-full)] px-[var(--segment-padding,var(--spacing-3))] transition-[background-color,color,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
							fullWidth && "min-w-0 w-full justify-center",
							!tiles &&
								value === option.value &&
								"bg-[var(--color-segment-active)] text-[var(--color-text-primary)] shadow-[var(--shadow-segment)]",
						)}
					>
						{typeof option.label === "string" ? (
							<span className="block max-w-[var(--width-segment-label)] truncate">{option.label}</span>
						) : (
							option.label
						)}
					</span>
					{option.badge && (
						<span className="pointer-events-none absolute end-0 top-0 -translate-y-1/2">{option.badge}</span>
					)}
				</label>
			))}
		</div>
	);
}
