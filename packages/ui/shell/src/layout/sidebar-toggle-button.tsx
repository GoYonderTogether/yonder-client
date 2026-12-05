import { cn, IconButton } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronLeft, PanelLeft, PanelRight } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

/** Desktop pane visibility, separate from dismissing or discarding the pane's contents. */
export function SidebarToggleButton({
	side,
	expanded,
	label,
	back = false,
	count,
	className,
	...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
	side: "left" | "right";
	expanded: boolean;
	label: string;
	back?: boolean;
	count?: number;
}) {
	const Icon = back ? ChevronLeft : side === "left" ? PanelLeft : PanelRight;
	return (
		<IconButton
			{...props}
			size="sm"
			data-sidebar-toggle={side}
			aria-label={label}
			title={label}
			aria-expanded={expanded}
			className={cn(
				"shrink-0 rounded-full aria-expanded:bg-[var(--color-bg-selected)]",
				Boolean(count) && "w-auto! px-[var(--spacing-2)]!",
				className,
			)}
		>
			<Icon size={back ? ICON_SIZE.lg : ICON_SIZE.md} aria-hidden="true" />
			{count ? <span className="text-micro font-medium tabular-nums">{count}</span> : null}
		</IconButton>
	);
}
