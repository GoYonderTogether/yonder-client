import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Button } from "../button/button.tsx";
import { cn } from "../cn.ts";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
	"aria-label": string;
	ref?: Ref<HTMLButtonElement>;
	children: ReactNode;
	variant?: "primary" | "ghost" | "secondary";
	size?: "sm" | "md";
}

/** The invisible extension gives the visual 32/40px control a 44px hit target. */
export function IconButton({ children, size = "md", variant = "ghost", className, ...props }: IconButtonProps) {
	return (
		<Button
			{...props}
			variant={variant}
			size={size}
			className={cn(
				variant === "ghost" && "ghost-icon",
				size === "sm" ? "w-[var(--control-sm)]" : "w-[var(--control-md)]",
				"icon-button px-0! after:absolute after:inset-[min(0px,calc((100%_-_var(--hit-target))/2))]",
				className,
			)}
		>
			{children}
		</Button>
	);
}
