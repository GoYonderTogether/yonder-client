import { type ReactNode, useState } from "react";

export interface ProgressItem {
	id: string;
	title: ReactNode;
	time: ReactNode;
	detail?: ReactNode;
}

export function ProgressTimeline({
	items,
	earlierLabel,
	label,
}: {
	items: readonly ProgressItem[];
	earlierLabel: string;
	label?: string;
}) {
	const [expanded, setExpanded] = useState(false);
	if (!items.length) return null;
	return (
		<div>
			<ol aria-label={label} className="m-0 list-none p-0">
				{(expanded ? items : items.slice(0, 3)).map((item) => (
					<li
						key={item.id}
						className="relative pb-[var(--spacing-5)] pl-[var(--spacing-5)] last:pb-0 before:absolute before:top-[10px] before:bottom-[-10px] before:left-[3px] before:w-px before:bg-[var(--color-border-default)] last:before:hidden after:absolute after:top-[7px] after:left-0 after:size-[7px] after:rounded-full after:bg-[var(--color-text-tertiary)] first:after:bg-[var(--color-text-primary)]"
					>
						<div className="text-body wrap-anywhere">{item.title}</div>
						<div className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)]">{item.time}</div>
						{item.detail}
					</li>
				))}
			</ol>
			{!expanded && items.length > 3 ? (
				<button
					type="button"
					className="mt-[var(--spacing-3)] ml-[var(--spacing-5)] text-caption text-[var(--color-text-secondary)] hover:underline"
					onClick={() => setExpanded(true)}
				>
					{earlierLabel}
				</button>
			) : null}
		</div>
	);
}
