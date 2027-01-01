import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn.ts";
import { IconButton } from "../icon-button/icon-button.tsx";
import { ListRow } from "../list/list.tsx";

export interface DisclosureProps {
	label: string;
	expanded: boolean;
	onToggle: () => void;
	/** ID of the panel the caller renders while expanded. */
	controls?: string | undefined;
	summary?: ReactNode;
	leading?: ReactNode;
	variant?: "inline" | "list" | "icon" | "section";
}

/** Controlled trigger. The owner keeps the draft when its panel unmounts. */
export function Disclosure({
	label,
	expanded,
	onToggle,
	controls,
	summary,
	leading,
	variant = "inline",
}: DisclosureProps) {
	const trigger = {
		"aria-expanded": expanded,
		"aria-controls": expanded ? controls : undefined,
		onClick: onToggle,
	};
	const chevron = (
		<ChevronDown
			aria-hidden
			className={cn(
				"size-[var(--icon-sm)] shrink-0 motion-safe:transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
				variant === "section" ? !expanded && "-rotate-90 rtl:rotate-90" : expanded && "rotate-180",
			)}
		/>
	);
	if (variant === "icon") {
		return (
			<IconButton {...trigger} size="sm" aria-label={label} title={label}>
				{chevron}
			</IconButton>
		);
	}
	if (variant === "list") return <ListRow {...trigger} title={label} leading={leading} trailing={chevron} />;
	if (variant === "section") {
		return (
			<button
				{...trigger}
				type="button"
				className="flex min-h-[var(--control-md)] w-full cursor-pointer items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] text-start text-h3 font-semibold hover:bg-[var(--color-bg-hover)] active:bg-[var(--color-bg-active)]"
			>
				{leading}
				{label}
				<span className="me-auto text-caption font-normal text-[var(--color-text-secondary)] tabular-nums">
					{summary}
				</span>
				<span className="text-[var(--color-text-secondary)]">{chevron}</span>
			</button>
		);
	}
	return (
		<button
			{...trigger}
			type="button"
			className="-mx-[var(--spacing-1)] flex min-h-[var(--control-md)] w-[calc(100%+2*var(--spacing-1))] cursor-pointer rounded-[var(--radius-control-sm)] px-[var(--spacing-1)] items-center gap-[var(--spacing-2)] text-start text-body font-medium text-[var(--color-text-primary)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] active:bg-[var(--color-bg-active)]"
		>
			{leading}
			<span>{label}</span>
			<span aria-hidden className="ms-auto truncate text-caption font-normal text-[var(--color-text-tertiary)]">
				{!expanded && summary}
			</span>
			{chevron}
		</button>
	);
}
