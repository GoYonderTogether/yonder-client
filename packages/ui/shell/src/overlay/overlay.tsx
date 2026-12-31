import { cn, IconButton } from "@yonder/ui-components";
import type { ResolvedTheme } from "@yonder/ui-tokens";
import { ChevronLeft, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import { useShellChrome } from "../layout/shell-context.tsx";
import { useChromeSize } from "../layout/use-chrome-size.ts";
import { GesturePanel } from "../navigation/gesture-panel.tsx";
import { useDismiss } from "../navigation/use-dismiss.ts";
import type { LayoutMode } from "../responsive/layout-mode.ts";
import { useVisualViewport } from "../responsive/use-visual-viewport.ts";
import { OverlayBackdrop } from "./overlay-backdrop.tsx";

export interface OverlayProps {
	open: boolean;
	/** Preserve a local theme across the document.body portal. */
	theme?: ResolvedTheme | undefined;
	onClose: () => void;
	title: string;
	hideTitle?: boolean;
	mode: LayoutMode;
	children: ReactNode;
	footer?: ReactNode;
	/** Keeps a primary editor action visible above a mobile keyboard. */
	headerAction?: ReactNode;
	headerTools?: ReactNode;
	/**
	 * `alert` is a reading/legacy card: 360 wide on desktop, bottom sheet on mobile, no page header or close control.
	 * `confirm` is a decision card: centered on both mobile (`min(316px, 100vw - 56px)`) and desktop, no page header or close control.
	 */
	size?: "content" | "small" | "wide" | "landscape" | "picker" | "alert" | "confirm";
	closeLabel?: string;
	mobileBackLabel?: string;
	mobilePresentation?: "page" | "sheet" | "tall-sheet" | "large-sheet";
	onExpand?: () => void;
	expandLabel?: string;
}

/**
 * Dialogs retain desktop geometry; constrained windows share the right-hand navigation surface.
 * Rendered into `document.body`: a dialog opened from inside the side panel or a sliding page must
 * not be clipped by, or positioned against, that panel's transform.
 */
export function Overlay({
	open,
	theme,
	onClose,
	title,
	hideTitle = false,
	mode,
	children,
	footer,
	headerAction,
	headerTools,
	size,
	closeLabel = "close",
	mobileBackLabel,
	mobilePresentation = "page",
	onExpand,
	expandLabel,
}: OverlayProps) {
	const { desktop } = useShellChrome();
	const confirm = size === "confirm";
	const alert = size === "alert" || confirm;
	// A confirmation has no header to leave from: `confirm` is centered on every viewport,
	// while `alert` stays an alert card on desktop widths and a bottom sheet on a phone.
	const landscape = desktop && (size === "landscape" || size === "picker");
	const centered = alert
		? confirm || mode !== "mobile"
		: landscape || mode === "wide" || (mode !== "mobile" && mobilePresentation !== "page");
	const back = !centered && mobileBackLabel;
	const content = centered && size === "content";
	const square = desktop && centered && !alert && !landscape && !content;
	// A confirmation is never a full page on a phone: without a header it would have no exit.
	const sheet = !centered && (mobilePresentation !== "page" || alert);
	const tallSheet = sheet && mobilePresentation === "tall-sheet";
	const expandable = tallSheet && Boolean(onExpand);
	const viewport = useRef<HTMLDivElement>(null);
	const hasHeaderAction = Boolean(headerAction);
	const followKeyboard = sheet || confirm || (!centered && hasHeaderAction);
	useVisualViewport(viewport, open && followKeyboard);
	const nativeFrame = !centered && !sheet;
	const header = useChromeSize("--frame-header-height", open && nativeFrame);
	useDismiss(open && centered, onClose, 20);
	if (typeof document === "undefined") return null;
	return createPortal(
		<AnimatePresence>
			{open ? (
				<div
					ref={viewport}
					data-theme={theme}
					className={cn(
						"pointer-events-none fixed inset-x-0 z-50 flex [--dialog-max-height:85dvh] [&>[aria-modal=true]]:pointer-events-auto [&>[data-overlay-backdrop]]:pointer-events-auto",
						followKeyboard ? "top-[var(--app-offset-top,0px)] h-[var(--app-height,100dvh)]" : "inset-y-0",
						expandable && "overflow-hidden",
					)}
					role="presentation"
				>
					{expandable ? (
						<div aria-hidden className="absolute inset-0 bg-[var(--color-bg-overlay)]" />
					) : (
						<OverlayBackdrop onClose={onClose} closeLabel={closeLabel} />
					)}
					<GesturePanel
						open
						inline={centered}
						onBack={onClose}
						onExpand={expandable ? onExpand : undefined}
						layerKey={`action:${title}`}
						label={title}
						modal
						priority={20}
						side={sheet ? "bottom" : "right"}
						className={cn(
							"z-10",
							confirm && "outline-none [--dialog-max-height:min(85dvh,calc(var(--app-height,100dvh)_-_32px))]",
							sheet && !centered ? "glass-sheet" : "bg-[var(--color-bg-surface)]",
							centered
								? cn(
										"m-auto !flex-none max-h-[var(--dialog-max-height)] overflow-hidden rounded-[var(--radius-panel)] border border-[var(--color-border-subtle)] shadow-[var(--shadow-lg)]",
										confirm && mode === "mobile"
											? "w-[min(316px,100vw_-_56px)]"
											: alert
												? "w-[min(var(--dialog-width-alert),90vw)]"
												: content
													? "w-[min(var(--dialog-width-wide),90vw)] [--dialog-max-height:min(85dvh,32rem)]"
													: landscape
														? size === "picker"
															? "w-[min(calc(var(--dialog-width-wide)_+_var(--spacing-5)*4),90vw)] [--dialog-max-height:min(85dvh,calc(var(--dialog-width-wide)_+_var(--spacing-5)*3),85vw)]"
															: "w-[min(var(--dialog-width-wide),90vw)] [--dialog-max-height:min(85dvh,var(--dialog-width),70vw)]"
														: square
															? cn(
																	"w-[var(--dialog-size)] min-h-[min(var(--dialog-size),var(--dialog-max-height))] [--dialog-size:min(var(--dialog-width),90vw,max(var(--dialog-width-min),var(--dialog-max-height)))]",
																	size === "small" && "[--dialog-width:var(--dialog-width-min)]",
																	size === "wide" && "[--dialog-width:var(--dialog-width-wide)]",
																)
															: size === "wide"
																? "w-[min(880px,90vw)]"
																: "w-[min(560px,90vw)]",
									)
								: sheet
									? cn(
											"!top-auto bottom-0 w-full rounded-t-[var(--radius-panel)] pb-[var(--dock-bottom-inset,var(--safe-area-bottom,env(safe-area-inset-bottom)))]",
											tallSheet
												? expandable
													? "h-[min(calc(77dvh+var(--sheet-expansion,0px)),var(--app-height,100dvh))] !overflow-visible"
													: "h-[min(70dvh,var(--app-height,100dvh))]"
												: mobilePresentation === "large-sheet"
													? "h-[min(80dvh,var(--app-height,100dvh))]"
													: "max-h-[min(var(--dialog-max-height),var(--app-height,100dvh))]",
										)
									: "h-full w-full",
						)}
					>
						{expandable ? (
							<>
								<button
									type="button"
									data-overlay-backdrop
									tabIndex={-1}
									aria-label={closeLabel}
									onClick={onClose}
									className="absolute inset-x-0 bottom-full h-[var(--app-height,100dvh)] touch-none"
								/>
								<button
									type="button"
									data-sheet-handle
									aria-label={expandLabel}
									onKeyDown={(event) => {
										if (event.key === "ArrowUp") {
											event.preventDefault();
											event.currentTarget.click();
										} else if (event.key === "ArrowDown") {
											event.preventDefault();
											onClose();
										}
									}}
									className="flex shrink-0 touch-none justify-center py-[var(--spacing-3)]"
								>
									<span className="h-[var(--spacing-1)] w-[var(--spacing-8)] rounded-full bg-[var(--color-border-subtle)]" />
								</button>
							</>
						) : sheet ? (
							<div
								data-sheet-handle
								aria-hidden
								className="flex shrink-0 touch-none justify-center py-[var(--spacing-3)]"
							>
								<span className="h-[var(--spacing-1)] w-[var(--spacing-8)] rounded-full bg-[var(--color-border-subtle)]" />
							</div>
						) : null}
						<div
							data-native-sheet={sheet || undefined}
							data-shell-frame={nativeFrame || undefined}
							className="relative flex min-h-0 flex-1 flex-col"
						>
							{!expandable && !alert ? (
								<div
									ref={header}
									data-sheet-header={sheet || undefined}
									data-frame-header={nativeFrame || undefined}
									className={cn(
										"relative shrink-0 items-center justify-between px-[var(--spacing-5)]",
										hasHeaderAction ? "grid grid-cols-[1fr_auto_1fr]" : "flex",
										hideTitle ? "py-[var(--spacing-2)]" : "py-[var(--spacing-4)]",
										sheet && "touch-none",
									)}
									style={
										centered || sheet
											? undefined
											: { paddingTop: "calc(var(--safe-area-top, env(safe-area-inset-top)) + var(--spacing-4))" }
									}
								>
									<h2
										className={cn(
											"min-w-0 text-h3 text-[var(--color-text-primary)] [overflow-wrap:anywhere]",
											hideTitle && "sr-only",
											back && !hasHeaderAction && "w-full px-[var(--spacing-8)] text-center",
										)}
									>
										{title}
									</h2>
									{headerTools && <div className="ms-auto me-[var(--spacing-3)]">{headerTools}</div>}
									<IconButton
										size={back ? "md" : "sm"}
										onClick={onClose}
										aria-label={back || closeLabel}
										variant={hideTitle ? "secondary" : "ghost"}
										className={cn(
											"shrink-0",
											hideTitle && "ms-auto rounded-full!",
											hasHeaderAction && "order-first justify-self-start",
											back && !hasHeaderAction && "absolute! left-[max(var(--spacing-4),var(--safe-area-left,0px))]",
										)}
									>
										{back ? (
											<ChevronLeft className="size-[var(--icon-lg)]" aria-hidden />
										) : (
											<X className="size-[var(--icon-md)]" aria-hidden />
										)}
									</IconButton>
									{hasHeaderAction && <div className="justify-self-end">{headerAction}</div>}
								</div>
							) : alert ? (
								/* An alert has no visible header row: the accessible name comes from a hidden heading,
								   and the visible title is part of the centred content. */
								<h2 className="sr-only">{title}</h2>
							) : null}
							<div
								data-overlay-body
								data-frame-scroll={nativeFrame || undefined}
								className={cn(
									"min-h-0 flex-1",
									tallSheet ? "flex flex-col overflow-hidden" : "overflow-y-auto overscroll-contain",
									square && "flex flex-col [&>*]:shrink-0",
								)}
							>
								{children}
							</div>
							{footer ? (
								<div
									data-overlay-footer
									className={cn(
										"flex shrink-0 flex-wrap justify-end gap-[var(--spacing-3)] px-[var(--spacing-5)] py-[var(--spacing-4)]",
										"[&_button]:rounded-[var(--radius-full)]",
										!centered &&
											"ps-[max(var(--spacing-5),var(--safe-area-left,0px))] pe-[max(var(--spacing-5),var(--safe-area-right,0px))]",
										nativeFrame && "pb-[calc(var(--spacing-4)+var(--safe-area-bottom,env(safe-area-inset-bottom)))]",
									)}
								>
									{footer}
								</div>
							) : null}
						</div>
					</GesturePanel>
				</div>
			) : null}
		</AnimatePresence>,
		document.body,
	);
}
