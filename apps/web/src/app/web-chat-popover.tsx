import { cn, MenuSurface } from "@yonder/ui-components";
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useRef } from "react";

type AnchorProps = {
	ref: RefObject<HTMLButtonElement | null>;
	"aria-expanded": boolean;
	"aria-controls": string | undefined;
	"aria-haspopup": "dialog" | undefined;
	onClick: () => void;
};

/** Shared anchored surface for the desktop Web chat corners. It never occupies layout space. */
export function WebChatPopover({
	label,
	open,
	onOpenChange,
	align = "start",
	role = "region",
	roomy = false,
	trigger,
	children,
}: {
	label: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	align?: "start" | "end";
	role?: "region" | "dialog";
	roomy?: boolean;
	trigger: (anchor: AnchorProps) => ReactNode;
	children: (close: () => void) => ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLButtonElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const id = useId();

	useEffect(() => {
		if (open) content.current?.focus({ preventScroll: true });
	}, [open]);

	// Tear down dismissal before an opened child pane moves focus during the same commit.
	useLayoutEffect(() => {
		if (!open) return;
		const dismiss = (event: Event) => {
			if (event.target instanceof Node && !root.current?.contains(event.target)) onOpenChange(false);
		};
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("focusin", dismiss);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("focusin", dismiss);
		};
	}, [open, onOpenChange]);

	const close = () => {
		onOpenChange(false);
		anchor.current?.focus({ preventScroll: true });
	};
	return (
		<div ref={root} data-web-chat-popover className={cn("pointer-events-auto", !roomy && "relative")}>
			{trigger({
				ref: anchor,
				"aria-expanded": open,
				"aria-controls": open ? id : undefined,
				"aria-haspopup": role === "dialog" ? "dialog" : undefined,
				onClick: open ? close : () => onOpenChange(true),
			})}
			{open ? (
				<MenuSurface
					id={id}
					role={role}
					aria-label={label}
					align={align}
					fitContent={false}
					surface="solid"
					frame="panel"
					className={cn(
						roomy
							? "w-[min(var(--width-form),calc(100vw_-_var(--rail-width)_-_var(--spacing-8)))]"
							: "w-[min(calc(var(--dialog-width-min)_-_var(--spacing-5)),calc(100vw_-_var(--rail-width)_-_var(--spacing-8)))]",
					)}
					onKeyDown={(event) => {
						if (event.key !== "Escape" || event.defaultPrevented) return;
						event.preventDefault();
						event.stopPropagation();
						close();
					}}
				>
					<div
						ref={content}
						tabIndex={-1}
						className={cn(
							"overflow-y-auto overscroll-contain outline-none",
							roomy ? "max-h-[min(70dvh,32rem)]" : "max-h-[min(52dvh,24rem)]",
						)}
					>
						{children(close)}
					</div>
				</MenuSurface>
			) : null}
		</div>
	);
}
