import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";

interface WebKitGestureEvent extends Event {
	scale: number;
}

type Point = { x: number; y: number };

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SWIPE_THRESHOLD = 56;
const DISMISS_THRESHOLD = 100;

function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

function clampOffset(offset: Point, scale: number, width: number, height: number): Point {
	if (scale <= 1 || width <= 0 || height <= 0) return { x: 0, y: 0 };
	const maxX = ((scale - 1) * width) / 2;
	const maxY = ((scale - 1) * height) / 2;
	return { x: clamp(offset.x, -maxX, maxX), y: clamp(offset.y, -maxY, maxY) };
}

/**
 * Unified pointer + wheel + Safari gesture handler for full-screen photo preview.
 * Supports two-finger pinch-to-zoom around the pinch midpoint, clamped panning,
 * double-tap zoom, live horizontal swipe, pull-down dismiss, and debounced single tap.
 */
export function usePhotoGestures({
	resetKey,
	canPrev,
	canNext,
	onSwipe,
	onTap,
	onClose,
}: {
	resetKey: string;
	canPrev: boolean;
	canNext: boolean;
	onSwipe: (delta: -1 | 1) => void;
	onTap?: (() => void) | undefined;
	onClose?: (() => void) | undefined;
}) {
	const stageRef = useRef<HTMLDivElement>(null);
	const [scale, setScale] = useState(1);
	const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
	const [dragX, setDragX] = useState(0);
	const [dragY, setDragY] = useState(0);
	const [dragging, setDragging] = useState(false);

	const scaleRef = useRef(1);
	const offsetRef = useRef<Point>({ x: 0, y: 0 });
	const pointers = useRef(new Map<number, Point>());
	const pinch = useRef<{ distance: number; startScale: number; midpoint: Point; startOffset: Point } | null>(null);
	const drag = useRef<{
		start: Point;
		last: Point;
		startTime: number;
		mode: "none" | "pan" | "swipe" | "dismiss";
		moved: boolean;
	} | null>(null);
	const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const lastTapRef = useRef<{ time: number; point: Point }>({ time: 0, point: { x: 0, y: 0 } });

	const applyTransform = useCallback((nextScale: number, nextOffset: Point) => {
		const rect = stageRef.current?.getBoundingClientRect();
		const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
		const clampedOffset = clampOffset(nextOffset, clampedScale, rect?.width ?? 0, rect?.height ?? 0);
		scaleRef.current = clampedScale;
		offsetRef.current = clampedOffset;
		setScale(clampedScale);
		setOffset(clampedOffset);
	}, []);

	const reset = useCallback(() => {
		clearTimeout(tapTimer.current);
		pointers.current.clear();
		pinch.current = null;
		drag.current = null;
		scaleRef.current = 1;
		offsetRef.current = { x: 0, y: 0 };
		setScale(1);
		setOffset({ x: 0, y: 0 });
		setDragX(0);
		setDragY(0);
		setDragging(false);
	}, []);

	const zoomTo = useCallback(
		(targetScale: number, focalPoint?: Point) => {
			const rect = stageRef.current?.getBoundingClientRect();
			const nextScale = clamp(targetScale, MIN_SCALE, MAX_SCALE);
			if (nextScale <= 1 || !rect || !focalPoint) {
				applyTransform(nextScale, { x: 0, y: 0 });
				return;
			}
			const prevScale = scaleRef.current;
			const ratio = nextScale / prevScale;
			const relX = focalPoint.x - (rect.left + rect.width / 2);
			const relY = focalPoint.y - (rect.top + rect.height / 2);
			const nextOffset = {
				x: relX - (relX - offsetRef.current.x) * ratio,
				y: relY - (relY - offsetRef.current.y) * ratio,
			};
			applyTransform(nextScale, nextOffset);
		},
		[applyTransform],
	);

	// Reset zoom/offset cleanly whenever the shown photo changes.
	const prevKey = useRef(resetKey);
	useEffect(() => {
		if (prevKey.current !== resetKey) {
			prevKey.current = resetKey;
			reset();
		}
	}, [resetKey, reset]);

	useEffect(() => () => clearTimeout(tapTimer.current), []);

	// Desktop trackpad pinch / wheel zoom & Safari gesture events.
	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		let gestureBaseScale: number | null = null;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const factor = Math.exp(-event.deltaY * 0.0025);
			zoomTo(scaleRef.current * factor, { x: event.clientX, y: event.clientY });
		};
		const onGestureStart = (event: Event) => {
			event.preventDefault();
			gestureBaseScale = scaleRef.current;
		};
		const onGestureChange = (event: Event) => {
			event.preventDefault();
			if (gestureBaseScale !== null) {
				applyTransform(gestureBaseScale * (event as WebKitGestureEvent).scale, offsetRef.current);
			}
		};
		const onGestureEnd = (event: Event) => {
			event.preventDefault();
			gestureBaseScale = null;
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		el.addEventListener("gesturestart", onGestureStart, { passive: false });
		el.addEventListener("gesturechange", onGestureChange, { passive: false });
		el.addEventListener("gestureend", onGestureEnd, { passive: false });
		return () => {
			el.removeEventListener("wheel", onWheel);
			el.removeEventListener("gesturestart", onGestureStart);
			el.removeEventListener("gesturechange", onGestureChange);
			el.removeEventListener("gestureend", onGestureEnd);
		};
	}, [applyTransform, zoomTo]);

	// Keyboard navigation & zoom shortcuts.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "ArrowLeft" && canPrev) onSwipe(-1);
			else if (event.key === "ArrowRight" && canNext) onSwipe(1);
			else if (event.key === "+" || event.key === "=") zoomTo(scaleRef.current * 1.25);
			else if (event.key === "-") zoomTo(scaleRef.current / 1.25);
			else if (event.key === "0") reset();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [canNext, canPrev, onSwipe, reset, zoomTo]);

	const startPinch = () => {
		const values = [...pointers.current.values()];
		const first = values[0];
		const second = values[1];
		if (!first || !second) return;
		clearTimeout(tapTimer.current);
		setDragX(0);
		setDragY(0);
		setDragging(true);
		if (drag.current) drag.current.moved = true;
		pinch.current = {
			distance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
			startScale: scaleRef.current,
			midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
			startOffset: offsetRef.current,
		};
	};

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.pointerType === "mouse" && event.button !== 0) return;
		event.currentTarget.setPointerCapture?.(event.pointerId);
		const point = { x: event.clientX, y: event.clientY };
		pointers.current.set(event.pointerId, point);
		if (pointers.current.size === 2) {
			startPinch();
			return;
		}
		if (pointers.current.size === 1) {
			drag.current = {
				start: point,
				last: point,
				startTime: Date.now(),
				mode: scaleRef.current > 1 ? "pan" : "none",
				moved: false,
			};
			setDragging(true);
		}
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const prev = pointers.current.get(event.pointerId);
		if (!prev) return;
		const current = { x: event.clientX, y: event.clientY };
		pointers.current.set(event.pointerId, current);

		if (pointers.current.size >= 2 && pinch.current) {
			const values = [...pointers.current.values()];
			const first = values[0];
			const second = values[1];
			if (!first || !second) return;
			const dist = Math.hypot(second.x - first.x, second.y - first.y);
			const nextScale = clamp(pinch.current.startScale * (dist / pinch.current.distance), MIN_SCALE, MAX_SCALE);
			const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
			const rect = stageRef.current?.getBoundingClientRect();
			if (rect) {
				const ratio = nextScale / pinch.current.startScale;
				const relStartX = pinch.current.midpoint.x - (rect.left + rect.width / 2);
				const relStartY = pinch.current.midpoint.y - (rect.top + rect.height / 2);
				const nextOffset = {
					x: mid.x - (rect.left + rect.width / 2) - (relStartX - pinch.current.startOffset.x) * ratio,
					y: mid.y - (rect.top + rect.height / 2) - (relStartY - pinch.current.startOffset.y) * ratio,
				};
				applyTransform(nextScale, nextOffset);
			} else {
				applyTransform(nextScale, offsetRef.current);
			}
			return;
		}

		const activeDrag = drag.current;
		if (!activeDrag) return;
		const dx = current.x - activeDrag.start.x;
		const dy = current.y - activeDrag.start.y;
		if (Math.hypot(dx, dy) > 6) activeDrag.moved = true;

		if (activeDrag.mode === "pan" || scaleRef.current > 1) {
			activeDrag.mode = "pan";
			applyTransform(scaleRef.current, {
				x: offsetRef.current.x + (current.x - prev.x),
				y: offsetRef.current.y + (current.y - prev.y),
			});
			activeDrag.last = current;
			return;
		}

		if (activeDrag.mode === "none" && activeDrag.moved) {
			if (onClose && dy > 12 && dy > Math.abs(dx) * 1.3) activeDrag.mode = "dismiss";
			else if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.1) activeDrag.mode = "swipe";
		}
		if (activeDrag.mode === "swipe") {
			const edgeDamp = (dx > 0 && !canPrev) || (dx < 0 && !canNext) ? 0.35 : 1;
			setDragX(dx * edgeDamp);
		} else if (activeDrag.mode === "dismiss") {
			setDragY(Math.max(0, dy));
		}
		activeDrag.last = current;
	};

	const finishPointer = (pointerId: number, cancelled: boolean) => {
		if (!pointers.current.has(pointerId)) return;
		const point = pointers.current.get(pointerId);
		pointers.current.delete(pointerId);

		if (pinch.current && pointers.current.size < 2) {
			pinch.current = null;
			if (pointers.current.size === 1) {
				const remaining = [...pointers.current.values()][0];
				if (remaining) {
					drag.current = {
						start: remaining,
						last: remaining,
						startTime: Date.now(),
						mode: scaleRef.current > 1 ? "pan" : "none",
						moved: true,
					};
				}
				return;
			}
		}

		if (pointers.current.size > 0) return;
		setDragging(false);
		const activeDrag = drag.current;
		drag.current = null;
		if (!activeDrag || cancelled) {
			setDragX(0);
			setDragY(0);
			return;
		}

		const dx = (point?.x ?? activeDrag.last.x) - activeDrag.start.x;
		const dy = (point?.y ?? activeDrag.last.y) - activeDrag.start.y;
		const elapsed = Math.max(1, Date.now() - activeDrag.startTime);
		const velocityX = Math.abs(dx) / elapsed;

		if (activeDrag.mode === "dismiss") {
			setDragY(0);
			if (dy > DISMISS_THRESHOLD && onClose) onClose();
			return;
		}
		if (activeDrag.mode === "swipe") {
			setDragX(0);
			const shouldMove = Math.abs(dx) > SWIPE_THRESHOLD || (Math.abs(dx) > 28 && velocityX > 0.35);
			if (shouldMove) {
				if (dx < 0 && canNext) onSwipe(1);
				else if (dx > 0 && canPrev) onSwipe(-1);
			}
			return;
		}

		if (!activeDrag.moved && point) {
			const now = Date.now();
			const last = lastTapRef.current;
			if (now - last.time < 280 && Math.hypot(point.x - last.point.x, point.y - last.point.y) < 32) {
				clearTimeout(tapTimer.current);
				lastTapRef.current = { time: 0, point: { x: 0, y: 0 } };
				if (scaleRef.current > 1) zoomTo(1);
				else zoomTo(DOUBLE_TAP_SCALE, point);
			} else {
				lastTapRef.current = { time: now, point };
				clearTimeout(tapTimer.current);
				tapTimer.current = setTimeout(() => {
					onTap?.();
				}, 240);
			}
		}
	};

	const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
		clearTimeout(tapTimer.current);
		if (scaleRef.current > 1) zoomTo(1);
		else zoomTo(DOUBLE_TAP_SCALE, { x: event.clientX, y: event.clientY });
	};

	return {
		stageRef,
		scale,
		offset,
		dragX,
		dragY,
		dragging,
		reset,
		zoomTo,
		handlers: {
			onPointerDown,
			onPointerMove,
			onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event.pointerId, false),
			onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event.pointerId, true),
			onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event.pointerId, false),
			onDoubleClick,
		},
	};
}
