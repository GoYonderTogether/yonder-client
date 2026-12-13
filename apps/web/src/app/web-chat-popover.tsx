import { cn, IconButton, MenuSurface } from "@yonder/ui-components";
import { GesturePanel, Overlay, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { type MouseEventHandler, type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { usePreviewHistory } from "../preview/use-preview-history.ts";

export type WebChatAnchor = {
	ref: (node: HTMLElement | null) => void;
	"aria-expanded": boolean;
	"aria-controls": string | undefined;
	"aria-haspopup": "dialog";
	onMouseDown: MouseEventHandler<HTMLElement>;
	onClick: () => void;
};

/** Status belongs to this chat, independent of the currently open reader or settings page. */
export function WebChatPopover({
	label,
	trailing,
	statusText,
	trigger,
	children,
}: {
	label: string;
	trailing?: boolean;
	statusText?: string | undefined;
	trigger: (anchor: WebChatAnchor) => ReactNode;
	children: (close: () => void, statusText?: string) => ReactNode;
}) {
	const { t } = useTranslation();
	const { desktop, mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	const sheet = trailing && !desktop;
	const fullscreen = !trailing && !desktop;
	const anchored = open && desktop === true;
	const root = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const id = useId();
	const close = () => {
		setOpen(false);
		anchor.current?.focus({ preventScroll: true });
	};

	const revealFrom = useCallback(() => anchor.current?.querySelector("[data-chat-agent-avatar]") ?? anchor.current, []);
	usePreviewHistory(close, fullscreen && open);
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
				// WebKit can focus an ancestor and dismiss the panel before the trigger's click.
				onMouseDown: (event) => {
					if (anchored && event.button === 0) event.preventDefault();
				},
				onClick: open ? close : () => setOpen(true),
			})}
			{fullscreen ? (
				createPortal(
					<AnimatePresence>
						{open ? (
							<div className="pointer-events-none fixed inset-0 z-50 has-data-[revealing]:[filter:drop-shadow(var(--shadow-sm))_drop-shadow(var(--shadow-md))]">
								<GesturePanel
									open
									modal
									layerKey="bot-status"
									label={label}
									priority={19}
									revealFrom={revealFrom}
									onBack={close}
									className="pointer-events-auto bg-[var(--color-bg-surface)] px-[max(var(--spacing-4),var(--safe-area-left,env(safe-area-inset-left)),var(--safe-area-right,env(safe-area-inset-right)))] pt-[var(--safe-area-top,env(safe-area-inset-top))]"
								>
									<div className="glass-actions absolute z-10 mt-[var(--spacing-3)]">
										<IconButton size="sm" aria-label={t("app.close")} onClick={close}>
											<X size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />
										</IconButton>
									</div>
									{children(close, statusText)}
								</GesturePanel>
							</div>
						) : null}
					</AnimatePresence>,
					document.body,
				)
			) : sheet ? (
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
						{children(close, statusText)}
					</div>
				</MenuSurface>
			) : null}
		</div>
	);
}
