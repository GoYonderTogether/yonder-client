import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "../cn.ts";
import { Spinner } from "../feedback/loading.tsx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "destructive" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
	variant?: ButtonVariant;
	size?: ButtonSize;
	/** Shows a spinner and blocks input; the width does not change. */
	loading?: boolean;
	/** Fills the container. */
	block?: boolean;
	/** Capsule corners, for the action row of a dialog or a small window (FLOATING-LAYER 7.2). */
	pill?: boolean;
	/** @internal IconButton supplies an accessible name, a square frame and a larger touch target. */
	iconOnly?: boolean;
	children?: ReactNode;
}

/*
 * No black buttons (样式规范第 2 条). The primary action is the accent; everything else is a
 * filled grey that darkens on hover, so a screen full of buttons stays quiet.
 */
const VARIANTS: Record<ButtonVariant, string> = {
	primary:
		"bg-[var(--color-accent)] text-[var(--color-on-accent)] enabled:hover:bg-[var(--color-accent-hover)] enabled:active:bg-[var(--color-accent-hover)]",
	secondary:
		"bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)] enabled:hover:bg-[var(--color-bg-subtle-hover)] enabled:active:bg-[var(--color-bg-active)]",
	ghost:
		"bg-transparent text-[var(--color-text-primary)] enabled:hover:bg-[var(--color-bg-hover)] enabled:active:bg-[var(--color-bg-active)]",
	danger:
		"bg-[var(--color-danger-subtle)] text-[var(--color-danger)] enabled:hover:bg-[var(--color-danger)] enabled:hover:text-[var(--color-danger-inverse)] enabled:active:bg-[var(--color-danger-hover)] enabled:active:text-[var(--color-danger-inverse)]",
	/* The button that commits an irreversible action inside a confirmation: solid, so it reads as the weighty choice. */
	destructive:
		"bg-[var(--color-danger)] text-[var(--color-danger-inverse)] enabled:hover:bg-[var(--color-danger-hover)] enabled:active:bg-[var(--color-danger-hover)]",
	link: "bg-transparent text-[var(--color-accent-text)] enabled:hover:text-[var(--color-accent-hover)] enabled:hover:underline",
};

const SIZES: Record<ButtonSize, string> = {
	sm: "h-[var(--control-sm)] text-caption",
	md: "h-[var(--control-md)] text-body",
	lg: "h-[var(--control-lg)] text-body",
};

const INSETS: Record<ButtonSize, string> = {
	sm: "px-[var(--spacing-3)]",
	md: "px-[var(--spacing-4)]",
	lg: "px-[var(--spacing-5)]",
};

/**
 * Trigger an action. One `primary` per region; `danger` needs a confirmation somewhere nearby.
 * Loading keeps the label in the layout so the button does not jump.
 */
export function Button({
	variant = "secondary",
	size = "md",
	loading = false,
	block = false,
	pill = false,
	iconOnly = false,
	className,
	disabled,
	children,
	type = "button",
	...rest
}: ButtonProps) {
	const extendTouchTarget = !iconOnly && (size === "sm" || variant === "link");
	return (
		<button
			type={type}
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			className={cn(
				"relative inline-flex select-none items-center justify-center gap-[var(--spacing-2)] font-medium",
				"transition-[background-color,color,transform,scale,opacity] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
				"motion-safe:enabled:active:scale-[0.97]",
				(variant === "primary" || variant === "destructive") &&
					"not-aria-pressed:focus-visible:outline-current not-aria-pressed:focus-visible:-outline-offset-4",
				"enabled:cursor-pointer disabled:cursor-not-allowed disabled:opacity-[var(--opacity-disabled)]",
				VARIANTS[variant],
				"aria-pressed:bg-[var(--color-bg-selected)] aria-pressed:text-[var(--color-text-primary)] aria-pressed:enabled:hover:bg-[var(--color-bg-selected)]",
				SIZES[size],
				extendTouchTarget &&
					"pointer-coarse:after:absolute pointer-coarse:after:inset-y-[min(0px,calc((100%_-_var(--hit-target))/2))]",
				// Adjacent links each take half the spacing-2 gap. IconButton owns its square target.
				extendTouchTarget &&
					(variant === "link" ? "pointer-coarse:after:-inset-x-[var(--spacing-1)]" : "pointer-coarse:after:inset-x-0"),
				pill
					? "rounded-[var(--radius-full)]"
					: size === "sm"
						? "rounded-[var(--radius-control-sm)]"
						: "rounded-[var(--radius-control)]",
				variant === "link" || iconOnly ? "px-0" : INSETS[size],
				block && "w-full",
				className,
			)}
			{...rest}
		>
			{loading ? <Spinner size="sm" className="absolute" /> : null}
			<span
				className={cn("icons-sm inline-flex min-w-0 items-center justify-center gap-[inherit]", loading && "opacity-0")}
			>
				{children}
			</span>
		</button>
	);
}
