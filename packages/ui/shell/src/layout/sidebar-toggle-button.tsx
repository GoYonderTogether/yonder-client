import { cn, IconButton } from "@yonder/ui-components";
import { Minus } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { SidebarGlyph } from "./top-bar.tsx";

/** Desktop pane visibility, separate from dismissing or discarding the pane's contents. */
export function SidebarToggleButton({
	side,
	expanded,
	label,
	className,
	...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
	side: "left" | "right";
	expanded: boolean;
	label: string;
}) {
	return (
		<IconButton
			{...props}
			size="sm"
			data-sidebar-toggle={side}
			aria-label={label}
			title={label}
			aria-expanded={expanded}
			className={cn(
				"shrink-0 rounded-full",
				side === "left" && "aria-expanded:bg-[var(--color-bg-selected)]",
				className,
			)}
		>
			{side === "left" ? <SidebarGlyph /> : <Minus aria-hidden="true" />}
		</IconButton>
	);
}
