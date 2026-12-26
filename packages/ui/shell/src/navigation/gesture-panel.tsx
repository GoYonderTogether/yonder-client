import { cn } from "@yonder/ui-components";
import { SPRING } from "@yonder/ui-tokens";
import {
	animate,
	type MotionValue,
	motion,
	useMotionValue,
	usePresence,
	useReducedMotion,
	useTransform,
} from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	closeDistance,
	EDGE_WIDTH,
	releasedToClose,
	releaseVelocity,
	type Sample,
	SLOP,
	SLOP_RATIO,
	slideDuration,
	track,
} from "./back-gesture.ts";
import { shellHaptic } from "./feedback.ts";
import { clearRecede, coversPageBelow, pageBelow, recede } from "./page-below.ts";
import { useDismiss } from "./use-dismiss.ts";

export interface GesturePanelProps {
	open: boolean;
	inline?: boolean;
	/** Keep the overlay and Back handling without sliding or accepting swipe gestures. */
	stationary?: boolean;
	initial?: boolean;
	/** Reveal a full page from its trigger, keeping the text at reading size throughout the gesture. */
	revealFrom?: () => Element | null;
	/** A desktop list is a stationary layout surface, not another stack page. */
	recedeBackground?: boolean;
	/** Fraction on screen, shared with a backdrop that tracks the same spring and finger. */
	progress?: MotionValue<number>;
	swipeAnywhere?: boolean;
	active?: boolean;
	side?: "left" | "right" | "bottom";
	layerKey: string;
	/** A stable name for the foreground page of a stack. */
	activeKey?: string;
	onBack: () => void;
	onExpand?: (() => void) | undefined;
	children: ReactNode;
	className?: string;
	label?: string;
	modal?: boolean;
	role?: "dialog" | "region";
	priority?: number;
}

/** One finger's gesture, measured once: a move never has to read layout again. */
interface Drag {
	id: number;
	startX: number;
	startY: number;
	/** Distance toward closing when the finger took the layer. */
	moved: number;
	/** Room above a tall sheet it can expand into, 0 for every other layer. */
	room: number;
	size: number;
	fromBackdrop: boolean;
	dragging: boolean;
	samples: Sample[];
	armed: boolean;
}

/**
 * Shared navigation surface: a page follows a finger from its closing edge and settles where the
 * release leaves it. With `inline` it is the visible page itself, and back is a button.
 *
 * The release thresholds and their unit tests live alongside `back-gesture.ts`.
 */
export function GesturePanel({
	open,
	inline = false,
	stationary = false,
	initial = true,
	revealFrom,
	recedeBackground = true,
	progress,
	swipeAnywhere = false,
	active = true,
	side = "right",
	layerKey,
	activeKey,
	onBack,
	onExpand,
	children,
	className,
	label,
	modal = false,
	role = modal ? "dialog" : "region",
	priority = 0,
}: GesturePanelProps) {
	const panel = useRef<HTMLElement>(null);
	const x = useMotionValue(0);
	const sheetOffset = useTransform(x, (value) => Math.max(0, value));
	const sheetExpansion = useTransform(x, (value) => `${Math.max(0, -value)}px`);
	const handedOff = useRef(false);
	const reduced = useReducedMotion();
	const [present, remove] = usePresence();
	const shown = open && present !== false;
	const retained = useRef(children);
	if (shown || inline) retained.current = children;
	const [visible, setVisible] = useState(open || inline);
	// An exit animation can finish after the layer is back open; completion reads the live state.
	const openRef = useRef(shown);
	openRef.current = shown;
	const initialized = useRef(false);
	const direction = side === "left" ? -1 : 1;
	const vertical = side === "bottom";
	const slidePage = !inline && !stationary && !vertical && !swipeAnywhere && !revealFrom;
	const gesture = useRef<Drag | null>(null);
	/** The size the layer is measured at, for the page beneath and for release distances. */
	const size = useRef(0);
	/** The page under this one, while a gesture or a transition shows it. */
	const under = useRef<HTMLElement | null>(null);
	const reveal = useRef<((progress: number) => void) | null>(null);
	/** A drag's release speed, including zero. Button and system Back have no drag to hand off. */
	const handoff = useRef<number | null>(null);
	const skipExit =
		!shown &&
		(!initialized.current || (present === false && !active) || inline || stationary || reduced || handedOff.current);
	const dragged = useRef(false);
	useDismiss(shown && active && !inline, onBack, priority);
	// A layer removed mid-transition must not leave the page it revealed held aside.
	useEffect(() => () => clearRecede(under.current), []);

	/** How far the layer is dragged toward closing, positive on either side. */
	const distance = () => direction * x.get();
	/** The share of the page beneath that this layer currently exposes: 0 covered, 1 gone. */
	const showUnder = useCallback(
		(moved: number) => {
			const exposed = size.current ? moved / size.current : 0;
			reveal.current?.(exposed);
			progress?.set(Math.max(0, Math.min(1, 1 - exposed)));
			recede(under.current, exposed, size.current, direction);
		},
		[direction, progress],
	);
	const hideUnder = useCallback(() => clearRecede(under.current), []);
	const attachUnder = useCallback(
		(element: HTMLElement) => {
			const anchorEl = revealFrom?.();
			const anchor = anchorEl?.getBoundingClientRect();
			if (anchor && anchorEl) {
				// Read the anchor once per transition, including after rotation. Drag frames only paint.
				const bounds = element.getBoundingClientRect();
				const insets = [
					anchor.top - bounds.top,
					bounds.right - anchor.right,
					bounds.bottom - anchor.bottom,
					anchor.left - bounds.left,
				];
				const parsedRadius = Number.parseFloat(getComputedStyle(anchorEl).borderRadius);
				const radius = Math.min(
					Math.min(anchor.width, anchor.height) / 2,
					Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : Number.POSITIVE_INFINITY,
				);
				const target = element.querySelector<HTMLElement>("[data-reveal-target]");
				if (target) target.style.transform = "";
				const full = target?.getBoundingClientRect();
				reveal.current = (progress) => {
					const ratio = Math.max(0, Math.min(1, progress));
					if (target && full?.width) {
						const dx = anchor.left + anchor.width / 2 - full.left - full.width / 2;
						const dy = anchor.top + anchor.height / 2 - full.top - full.height / 2;
						target.style.transform = ratio
							? `translate(${dx * ratio}px, ${dy * ratio}px) scale(${1 + (anchor.width / full.width - 1) * ratio})`
							: "";
					}
					element.toggleAttribute("data-revealing", ratio > 0);
					element.style.clipPath = ratio
						? `inset(${insets.map((n) => `${n * ratio}px`).join(" ")} round ${radius * ratio}px)`
						: "";
				};
			}
			under.current = recedeBackground && !vertical && coversPageBelow(element) ? pageBelow(element) : null;
		},
		[recedeBackground, revealFrom, vertical],
	);
	function expansionRoom(element: HTMLElement, height: number) {
		return Math.max(0, (element.parentElement?.clientHeight ?? height) - height - Math.min(0, x.get()));
	}

	// A phone page never overshoots its edge. Sheets and desktop keep their existing spring.
	const animateTo = useCallback(
		(target: number, velocity: number, onComplete: () => void) => {
			const remaining = target - x.get();
			if (reduced) {
				x.jump(target);
				showUnder(direction * target);
				onComplete();
				return;
			}
			// Portal pages sit outside the shell. The menu and avatar keep their own transitions.
			const slide = slidePage && document.querySelector('[data-layout-mode="mobile"], html[data-native-mobile="true"]');
			animate(x, target, {
				...(slide
					? { type: "tween", ease: "easeOut", duration: slideDuration(remaining, size.current, velocity) }
					: { type: "spring", ...SPRING.panel, velocity }),
				onUpdate: (value) => showUnder(direction * value),
				onComplete,
			});
		},
		[x, reduced, direction, showUnder, slidePage],
	);

	function expand(velocity = 0) {
		const element = panel.current;
		if (!element || !onExpand) return;
		const complete = () => {
			handedOff.current = true;
			onExpand();
		};
		const room = expansionRoom(element, element.getBoundingClientRect().height);
		if (reduced || !room) {
			x.stop();
			complete();
		} else animateTo(-room, velocity, complete);
	}

	useLayoutEffect(() => {
		const element = panel.current;
		if (!element) return;
		const bounds = element.getBoundingClientRect();
		const width = vertical ? bounds.height : bounds.width;
		size.current = width;
		if (inline || stationary) {
			hideUnder();
			x.jump(0);
			progress?.set(inline || shown ? 1 : 0);
			setVisible(inline || shown);
			initialized.current = true;
			return;
		}
		if (skipExit) {
			x.jump(direction * width);
			progress?.set(0);
			hideUnder();
			setVisible(false);
			return;
		}
		attachUnder(element);
		const velocity = shown ? x.getVelocity() : (handoff.current ?? x.getVelocity());
		if (shown) {
			setVisible(true);
			if (!initialized.current) x.jump(reduced || !initial ? 0 : direction * width);
			handoff.current = null;
		}
		initialized.current = true;
		reveal.current?.(width ? x.get() / width : 0);
		animateTo(shown ? 0 : direction * width, velocity, () => {
			hideUnder();
			if (!openRef.current) {
				setVisible(false);
				remove?.();
			}
		});
		return () => x.stop();
	}, [
		shown,
		inline,
		stationary,
		initial,
		direction,
		vertical,
		reduced,
		remove,
		skipExit,
		x,
		attachUnder,
		hideUnder,
		animateTo,
		progress,
	]);

	// Complete immediate exits after motion has committed its presence bookkeeping.
	useEffect(() => {
		if (skipExit) remove?.();
	}, [skipExit, remove]);

	useEffect(() => {
		if (!shown || !active || role !== "dialog") return;
		const previous = document.activeElement as HTMLElement | null;
		panel.current?.focus({ preventScroll: true });
		return () => {
			if (previous?.isConnected) previous.focus({ preventScroll: true });
		};
	}, [shown, active, role]);

	function move(current: Drag, event: PointerEvent<HTMLElement>) {
		const point = vertical ? event.clientY : event.clientX;
		if (point === current.samples.at(-1)?.point) return;
		track(current.samples, { time: event.timeStamp, point });
		const start = vertical ? current.startY : current.startX;
		const moved = current.moved + direction * (point - start);
		x.set(direction * Math.min(current.size, Math.max(-current.room, moved)));
		showUnder(distance());
	}

	function finish(event: PointerEvent<HTMLElement>, cancel: boolean) {
		const current = gesture.current;
		if (!current || current.id !== event.pointerId) return;
		gesture.current = null;
		if (!current.dragging) return;
		if (event.currentTarget.hasPointerCapture(event.pointerId))
			event.currentTarget.releasePointerCapture(event.pointerId);
		// A coalesced touch can report its final travel only on pointerup.
		if (!cancel && !vertical) move(current, event);
		const speed = cancel ? 0 : direction * releaseVelocity(current.samples, event.timeStamp);
		const moved = distance();
		const room = current.room;
		// A tall sheet expands on an upward pull before a short downward one can close it.
		if (!cancel && onExpand && !current.fromBackdrop && speed < 200 && moved < -Math.min(64, room / 2)) {
			expand(speed);
			return;
		}
		const threshold = onExpand ? Math.min(52, current.size * 0.35) : closeDistance(current.size);
		const projected = moved + Math.max(0, speed) * 0.18;
		// A sheet is opened by pulling it up and closed by throwing it down; a fling the other way is
		// the gesture for the other. Every page layer just closes.
		const closes = onExpand
			? !cancel && projected > threshold && speed > -200
			: !cancel && releasedToClose({ distance: moved, speed, closeThreshold: threshold });
		if (!closes) {
			animateTo(0, direction * speed, hideUnder);
			return;
		}
		handoff.current = direction * speed;
		onBack();
		// History may commit after the first paint. Only roll back a rejected exit, never delay a real one.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				if (!panel.current?.isConnected || !openRef.current || gesture.current?.dragging) return;
				handoff.current = null;
				animateTo(0, 0, hideUnder);
			}),
		);
	}

	return (
		<motion.section
			ref={panel}
			data-page-layer={shown && active ? (activeKey ?? layerKey) : layerKey}
			data-page-side={side}
			aria-label={label}
			role={role}
			aria-modal={modal && shown && active ? true : undefined}
			aria-hidden={!visible || !active || (!shown && !inline) || undefined}
			inert={(!shown && !inline) || !active}
			tabIndex={-1}
			style={{
				...(revealFrom ? {} : vertical ? { y: onExpand ? sheetOffset : x } : { x }),
				...(onExpand ? { "--sheet-expansion": sheetExpansion } : {}),
				visibility: visible || inline ? "visible" : "hidden",
				touchAction: inline || stationary || vertical ? "auto" : "pan-y",
			}}
			className={cn(
				slidePage && "slide-page",
				!shown && slidePage && "z-10",
				inline
					? "relative flex min-h-0 min-w-0 flex-1 flex-col"
					: "absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-[var(--color-bg-base)]",
				className,
			)}
			onPointerDown={(event) => {
				if (!shown || !active || inline || stationary || event.button !== 0 || !event.isPrimary) return;
				dragged.current = false;
				const target = event.target as HTMLElement;
				if (target.closest("[data-page-layer]") !== event.currentTarget) return;
				const fromBackdrop = Boolean(onExpand && target.closest("[data-overlay-backdrop]"));
				const fromSheetHeader =
					Boolean(target.closest("[data-sheet-header]")) &&
					!target.closest("button, a, input, textarea, select, [role=button]");
				if (vertical && !fromBackdrop && !fromSheetHeader && !target.closest("[data-sheet-handle]")) return;
				// Text fields, sliders and separators keep their own pointer. Rows and buttons do not:
				// a gesture that starts on one still goes back, and the click it would have fired is
				// cancelled once the finger actually moves.
				if (
					!(vertical && onExpand) &&
					target.closest(
						"input, textarea, select, [contenteditable=true], [role=slider], [role=separator], [data-no-back-gesture]",
					)
				)
					return;
				const rect = event.currentTarget.getBoundingClientRect();
				const edge = vertical
					? event.clientY - rect.top
					: direction > 0
						? event.clientX - rect.left
						: rect.right - event.clientX;
				if (!swipeAnywhere && edge > EDGE_WIDTH && !(vertical && onExpand)) return;
				gesture.current = {
					id: event.pointerId,
					startX: event.clientX,
					startY: event.clientY,
					moved: direction * x.get(),
					room: onExpand ? expansionRoom(event.currentTarget, rect.height) : 0,
					size: vertical ? rect.height : rect.width,
					fromBackdrop,
					dragging: false,
					samples: vertical ? [] : [{ time: event.timeStamp, point: event.clientX }],
					armed: false,
				};
			}}
			onPointerMove={(event) => {
				const current = gesture.current;
				if (!current || current.id !== event.pointerId) return;
				const point = vertical ? event.clientY : event.clientX;
				if (!current.dragging) {
					const across = point - (vertical ? current.startY : current.startX);
					const acrossOther = (vertical ? event.clientX : event.clientY) - (vertical ? current.startX : current.startY);
					// Sideways, deliberate, and mostly along this layer's axis: a tap, a scroll or a drag the
					// other way stays whatever it was. A sheet moves both ways, so either one arms it.
					if (
						!vertical &&
						(direction * across <= -SLOP || (Math.abs(acrossOther) >= SLOP && Math.abs(acrossOther) > Math.abs(across)))
					) {
						gesture.current = null;
						return;
					}
					const along = vertical ? Math.abs(across) : direction * across;
					if (along < SLOP || Math.abs(across) <= Math.abs(acrossOther) * SLOP_RATIO) return;
					x.stop();
					handoff.current = null;
					size.current = current.size;
					attachUnder(event.currentTarget);
					current.moved = distance();
					if (vertical) current.startY = event.clientY;
					current.dragging = true;
					dragged.current = true;
					event.currentTarget.setPointerCapture(event.pointerId);
				}
				event.preventDefault();
				move(current, event);
				// One tick when the page would leave on release; drifting back and over again stays quiet.
				if (!current.armed && distance() > closeDistance(current.size)) {
					current.armed = true;
					shellHaptic("selection");
				}
			}}
			onPointerUp={(event) => finish(event, false)}
			onPointerCancel={(event) => finish(event, true)}
			onLostPointerCapture={(event) => {
				// Touch initially captures the child under the finger. Transferring capture to this
				// panel bubbles the child's loss here, even though the panel now owns the pointer.
				if (event.target === event.currentTarget) finish(event, true);
			}}
			onClickCapture={(event) => {
				if (dragged.current) {
					event.preventDefault();
					event.stopPropagation();
					dragged.current = false;
				} else if (onExpand && (event.target as HTMLElement).closest("[data-sheet-handle]")) {
					expand();
				}
			}}
			onKeyDown={(event) => {
				if (!modal || !active || event.key !== "Tab") return;
				const controls = panel.current?.querySelectorAll<HTMLElement>(
					"button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex='0']",
				);
				const available = [...(controls ?? [])].filter(
					(element) => element.tabIndex >= 0 && !element.closest("[inert], [hidden], [aria-hidden=true]"),
				);
				const first = available[0];
				const last = available.at(-1);
				if (!first) {
					event.preventDefault();
					panel.current?.focus();
				} else if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
					event.preventDefault();
					last?.focus();
				} else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) {
					event.preventDefault();
					first.focus();
				}
			}}
		>
			{retained.current}
		</motion.section>
	);
}
