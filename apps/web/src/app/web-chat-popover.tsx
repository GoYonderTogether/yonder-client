import { cn, MenuSurface } from "@yonder/ui-components";
import { Overlay, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export type WebChatAnchor = {
	ref: (node: HTMLElement | null) => void;
	"aria-expanded": boolean;
	"aria-controls": string | undefined;
	"aria-haspopup": "dialog";
	onClick: () => void;
};

/** Status belongs to this chat, independent of the currently open reader or settings page. */
export function WebChatPopover({
	label,
	trailing,
	trigger,
	children,
}: {
	label: string;
	trailing?: boolean;
	trigger: (anchor: WebChatAnchor) => ReactNode;
	children: (close: () => void) => ReactNode;
}) {
	const { t } = useTranslation();
	const { desktop, mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	const sheet = trailing && !desktop;
	const anchored = open && !sheet;
	const root = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const id = useId();
	const close = () => {
		setOpen(false);
		anchor.current?.focus({ preventScroll: true });
	};

	useDismiss(anchored, close, 19);

	useLayoutEffect(() => {
		if (!anchored) return;
		content.current?.focus({ preventScroll: true });
		const dismiss = (event: Event) => {
			if (root.current?.contains(event.target as Node)) return;
			setOpen(false);
			// Let a tapped control take focus. Only restore it if the click landed on blank space.
			if (event.type === "pointerdown")
				requestAnimationFrame(() => {
					if (document.activeElement === document.body) anchor.current?.focus({ preventScroll: true });
				});
		};
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("focusin", dismiss);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("focusin", dismiss);
		};
	}, [anchored]);

	return (
		<div ref={root} data-web-chat-popover className={trailing ? "relative" : "contents"}>
			{trigger({
				ref: (node) => {
					anchor.current = node;
				},
				"aria-expanded": open,
				"aria-controls": anchored ? id : undefined,
				"aria-haspopup": "dialog",
				onClick: open ? close : () => setOpen(true),
			})}
			{sheet ? (
				<Overlay
					open={open}
					mode={mode}
					mobilePresentation="sheet"
					title={label}
					closeLabel={t("app.close")}
					onClose={close}
				>
					<div className="px-[var(--spacing-4)] pb-[var(--spacing-4)]">{open ? children(close) : null}</div>
				</Overlay>
			) : open ? (
				<MenuSurface
					id={id}
					role="dialog"
					aria-label={label}
					align="end"
					fitContent={false}
					frame="panel"
					className={cn(
						"pointer-events-auto",
						trailing
							? "origin-top-right animate-pop-in w-[min(var(--width-form),calc(100cqi_-_var(--spacing-8)))]"
							: "origin-[50%_calc(-1*var(--control-lg))] motion-safe:starting:scale-75 motion-safe:starting:opacity-0 motion-safe:transition-[scale,opacity] duration-[var(--duration-base)] ease-[var(--ease-decelerate)] start-0 mx-auto w-[min(var(--width-form),calc(100%_-_var(--spacing-6)))]",
					)}
				>
					<div
						ref={content}
						tabIndex={-1}
						className="max-h-[min(70dvh,32rem,calc(100dvh_-_var(--frame-header-height,var(--control-lg))_-_var(--native-dock-height,0px)_-_var(--spacing-12)))] overflow-y-auto overscroll-contain outline-none"
					>
						{children(close)}
					</div>
				</MenuSurface>
			) : null}
		</div>
	);
}
