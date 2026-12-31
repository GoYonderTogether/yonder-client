import { useDismiss, useShellChrome } from "@yonder/ui-shell";
import { type MouseEvent, type PointerEvent, type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { usePreviewHistory } from "../preview/use-preview-history.ts";
import "./message-fullscreen-reader.css";

const INTERACTIVE_SELECTOR = "a, button, pre, [data-message-reference], [data-device-file]";
const TAP_SLOP_PX = 6;
const ENTER_MS = 220;
const EXIT_MS = 170;
const ENTER_EASE = "cubic-bezier(.22,.75,.2,1)";
const EXIT_EASE = "cubic-bezier(.32,0,.67,0)";
const REST_SCALE = 0.9;
const MAX_OFFSET_RATIO = 0.22;

function prefersReducedMotion(): boolean {
	return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function originOffset(origin: HTMLElement | null): { dx: number; dy: number } {
	if (!origin?.isConnected || typeof window === "undefined") return { dx: 0, dy: 0 };
	const rect = origin.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight)
		return { dx: 0, dy: 0 };
	const maxDx = window.innerWidth * MAX_OFFSET_RATIO;
	const maxDy = window.innerHeight * MAX_OFFSET_RATIO;
	const rawDx = rect.left + rect.width / 2 - window.innerWidth / 2;
	const rawDy = rect.top + rect.height / 2 - window.innerHeight / 2;
	return {
		dx: Math.round(Math.max(-maxDx, Math.min(maxDx, rawDx))),
		dy: Math.round(Math.max(-maxDy, Math.min(maxDy, rawDy))),
	};
}

function useTapToClose(onClose: () => void) {
	const down = useRef<{ x: number; y: number; hadSelection: boolean } | null>(null);
	return {
		onPointerDown: (event: PointerEvent<HTMLElement>) => {
			if (!event.isPrimary) {
				down.current = null;
				return;
			}
			down.current = {
				x: event.clientX,
				y: event.clientY,
				hadSelection: Boolean(window.getSelection()?.toString().trim()),
			};
		},
		onClick: (event: MouseEvent<HTMLElement>) => {
			const start = down.current;
			down.current = null;
			if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) return;
			if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP_PX) return;
			if (start?.hadSelection || window.getSelection()?.toString().trim()) return;
			onClose();
		},
	};
}

function MobileMessageSurface({
	origin,
	label,
	footer,
	onClose,
	children,
}: {
	origin: HTMLElement | null;
	label: string;
	footer?: ReactNode;
	onClose: () => void;
	children: ReactNode;
}) {
	const surfaceRef = useRef<HTMLDivElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const closingRef = useRef(false);
	const mountedRef = useRef(true);
	const animRef = useRef<Animation | null>(null);
	const initialOffsetRef = useRef({ dx: 0, dy: 0 });

	const requestClose = useCallback(() => {
		if (closingRef.current) return;
		closingRef.current = true;
		animRef.current?.cancel();
		animRef.current = null;
		const surface = surfaceRef.current;
		if (!surface || prefersReducedMotion() || typeof surface.animate !== "function") {
			onClose();
			return;
		}
		const measured = originOffset(origin);
		const offset = measured.dx !== 0 || measured.dy !== 0 ? measured : initialOffsetRef.current;
		surface.style.willChange = "transform, opacity";
		const anim = surface.animate(
			[
				{ transform: "translate3d(0px, 0px, 0) scale(1)", opacity: 1 },
				{ transform: `translate3d(${offset.dx}px, ${offset.dy}px, 0) scale(${REST_SCALE})`, opacity: 0 },
			],
			{ duration: EXIT_MS, easing: EXIT_EASE, fill: "forwards" },
		);
		animRef.current = anim;
		const done = () => {
			if (mountedRef.current) onClose();
		};
		anim.finished.then(done, done);
	}, [origin, onClose]);

	useLayoutEffect(() => {
		mountedRef.current = true;
		closingRef.current = false;
		const surface = surfaceRef.current;
		scrollRef.current?.focus({ preventScroll: true });
		if (!surface) return;
		const offset = originOffset(origin);
		initialOffsetRef.current = offset;
		if (prefersReducedMotion() || typeof surface.animate !== "function") {
			return () => {
				mountedRef.current = false;
			};
		}
		surface.style.willChange = "transform, opacity";
		const anim = surface.animate(
			[
				{ transform: `translate3d(${offset.dx}px, ${offset.dy}px, 0) scale(${REST_SCALE})`, opacity: 0 },
				{ transform: "translate3d(0px, 0px, 0) scale(1)", opacity: 1 },
			],
			{ duration: ENTER_MS, easing: ENTER_EASE },
		);
		animRef.current = anim;
		const clearHint = () => {
			if (surfaceRef.current) surfaceRef.current.style.willChange = "auto";
		};
		anim.finished.then(clearHint, clearHint);
		return () => {
			mountedRef.current = false;
			anim.cancel();
			if (animRef.current === anim) animRef.current = null;
			surface.style.willChange = "auto";
		};
	}, [origin]);

	// Defer history.back() until unmount (after the exit animation finishes).
	usePreviewHistory(requestClose);
	useDismiss(true, requestClose, 35);
	const tapHandlers = useTapToClose(requestClose);

	return createPortal(
		<div
			ref={surfaceRef}
			role="dialog"
			aria-modal="true"
			aria-label={label}
			className="message-fullscreen-surface"
			data-has-footer={footer ? true : undefined}
			data-message-fullscreen="mobile"
		>
			<div ref={scrollRef} className="message-fullscreen-scroll" tabIndex={-1} {...tapHandlers}>
				<div className="message-fullscreen-body">{children}</div>
			</div>
			{footer}
		</div>,
		document.body,
	);
}

/** Mobile-only WeChat-style fullscreen reader with GPU transform+opacity transitions. */
export function MessageFullscreenReader({
	open,
	origin,
	label,
	footer,
	onClose,
	children,
}: {
	open: boolean;
	origin: HTMLElement | null;
	label: string;
	footer?: ReactNode;
	onClose: () => void;
	children: ReactNode;
}) {
	const { desktop } = useShellChrome();
	if (typeof document === "undefined" || desktop === true || !open) return null;
	return (
		<MobileMessageSurface footer={footer} origin={origin} label={label} onClose={onClose}>
			{children}
		</MobileMessageSurface>
	);
}
