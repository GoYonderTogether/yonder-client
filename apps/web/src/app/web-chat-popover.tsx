import { cn, IconButton, MenuSurface } from "@yonder/ui-components";
import { GesturePanel, Overlay, useDismiss, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import {
	type MouseEventHandler,
	type ReactNode,
	useCallback,
	useContext,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { usePreviewHistory } from "../preview/use-preview-history.ts";
import { ChatPortrait, createChatPortrait } from "./chat-portrait.ts";
import { ReturnToActivity } from "./focus-return.ts";

export type WebChatAnchor = {
	ref: (node: HTMLElement | null) => void;
	"aria-expanded": boolean;
	"aria-controls": string | undefined;
	"aria-haspopup": "dialog";
	onMouseDown: MouseEventHandler<HTMLElement>;
	onClick: () => void;
};

export type ChatPopoverContent = (
	close: () => void,
	statusText: string | undefined,
	childPage: (preferences: boolean) => { onOpened: () => void; onReturn: () => void },
	preferences: boolean,
) => ReactNode;
/** Status belongs to this chat, independent of the currently open reader or settings page. */
export function WebChatPopover({
	label,
	trailing,
	initialOpen = false,
	statusText,
	trigger,
	children,
}: {
	label: string;
	trailing?: boolean;
	initialOpen?: boolean;
	statusText?: string | undefined;
	trigger: (anchor: WebChatAnchor) => ReactNode;
	children: ChatPopoverContent;
}) {
	const { t } = useTranslation();
	const { desktop, mode } = useShellChrome();
	const [open, setOpen] = useState(initialOpen);
	const previous = useRef({ preferences: false, scroll: 0 });
	const [covered, setCovered] = useState(false);
	const returning = useContext(ReturnToActivity);
	useLayoutEffect(() => {
		if (returning && !trailing) {
			previous.current = { preferences: false, scroll: 0 };
			setOpen(true);
		}
	}, [returning, trailing]);
	const childPage = (preferences: boolean) => {
		// Keep the phone page still under the pushing child, including during a swipe back.
		if (fullscreen) return { onOpened: () => setCovered(true), onReturn: () => setCovered(false) };
		const scroll = content.current?.scrollTop ?? 0;
		return {
			onOpened: close,
			onReturn: () => {
				previous.current = { preferences, scroll };
				setOpen(true);
			},
		};
	};
	const sheet = trailing && !desktop;
	const fullscreen = !trailing && !desktop;
	const [portrait] = useState(() => (!trailing && typeof document !== "undefined" ? createChatPortrait() : null));
	const anchored = open && desktop === true;
	const root = useRef<HTMLDivElement>(null);
	const anchor = useRef<HTMLElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const id = useId();
	const close = () => {
		setCovered(false);
		setOpen(false);
		anchor.current?.focus({ preventScroll: true });
	};

	const revealFrom = useCallback(() => anchor.current?.querySelector("[data-reveal-source]") ?? anchor.current, []);
	usePreviewHistory(close, fullscreen && open && !covered);
	useDismiss(anchored, close, 19);

	useLayoutEffect(() => {
		if (open && previous.current.scroll && content.current) content.current.scrollTop = previous.current.scroll;
		if (!anchored) return;
		content.current?.focus({ preventScroll: true });
		const dismiss = (event: Event) => {
			if (
				root.current?.contains(event.target as Node) ||
				(event.target as Element).closest?.('[role="alertdialog"],[aria-modal="true"],[data-overlay-backdrop]')
			)
				return;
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
	}, [anchored, open]);

	return (
		<div ref={root} data-web-chat-popover className={trailing ? "relative" : "contents"}>
			<ChatPortrait value={fullscreen ? portrait : null}>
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
					onClick: open
						? close
						: () => {
								previous.current = { preferences: false, scroll: 0 };
								setOpen(true);
							},
				})}
			</ChatPortrait>
			{fullscreen ? (
				createPortal(
					<AnimatePresence>
						{open ? (
							<div className="pointer-events-none fixed inset-0 z-30">
								<GesturePanel
									open
									modal
									layerKey="bot-status"
									active={!covered}
									label={label}
									priority={19}
									revealFrom={revealFrom}
									onBack={close}
									className="pointer-events-auto bg-[var(--color-bg-surface)] px-[max(var(--spacing-4),var(--safe-area-left,env(safe-area-inset-left)),var(--safe-area-right,env(safe-area-inset-right)))] pt-[var(--safe-area-top,env(safe-area-inset-top))]"
								>
									<div data-reveal-layer="body" className="glass-actions absolute z-10 mt-[var(--spacing-3)]">
										<IconButton size="sm" aria-label={t("app.close")} onClick={close}>
											<X size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />
										</IconButton>
									</div>
									<ChatPortrait value={portrait}>
										{children(close, statusText, childPage, previous.current.preferences)}
									</ChatPortrait>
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
					<div className="px-[var(--spacing-4)] pb-[var(--spacing-4)]">
						{open ? children(close, undefined, childPage, false) : null}
					</div>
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
						{children(close, statusText, childPage, previous.current.preferences)}
					</div>
				</MenuSurface>
			) : null}
		</div>
	);
}
