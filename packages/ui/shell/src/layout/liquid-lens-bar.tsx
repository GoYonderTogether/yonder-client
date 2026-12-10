import { cn } from "@yonder/ui-components";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shellHaptic } from "../navigation/feedback.ts";
import { LiquidGlassSvgDefs } from "./liquid-glass-filter.tsx";

/** Which of the bar's two coincident layers a cell draws itself in. */
export type LiquidLensLayer = "base" | "lens";

export interface LiquidLensItem {
	id: string;
	/** The cell's accessible name. */
	label: string;
	/**
	 * The cell draws itself twice in the same box: once in the fixed bar (`base`, a muted outline)
	 * and once inside the lens (`lens`, the coloured form). The lens layer is clipped by the glass,
	 * so a cell the glass only half covers shows its coloured form inside and its outline outside.
	 */
	render: (layer: LiquidLensLayer) => ReactNode;
	selected: boolean;
	onSelect(): void;
	/** Extra classes for the cell box, for example a minimum width. */
	className?: string;
}

export interface LiquidLensBarProps {
	items: readonly LiquidLensItem[];
	ariaLabel: string;
	/** Layout of a cell's content in both layers, so the two stay registered. */
	cellClassName?: string;
	className?: string;
}

const INSTANT = { stiffness: 1000, damping: 100 };
/** The lens glides between cells; the press lift takes time, like the system's selection capsule. */
const GLIDE_SPRING = { stiffness: 460, damping: 34, mass: 0.78 };
const PRESS_SPRING = { stiffness: 380, damping: 22, mass: 0.7 };
const PRESS_LIFT = 1.16;
const DRAG_THRESHOLD = 6;
/** Past the bar's ends the lens is pulled only this share of the way, like rubber. */
const EDGE_DAMPING = 0.18;

interface DragState {
	pointerId: number;
	startX: number;
	/** Where in the lens the finger took hold, -0.5 (start edge) to 0.5 (end edge). */
	grab: number;
	moved: boolean;
	pressedIndex: number;
	/** The cell the finger last crossed into; its page is already showing. */
	currentIndex: number;
}

/**
 * A row of cells with one fixed glass bar and one glass lens that follows the finger.
 *
 * - Touch down: the lens glides to the pressed cell and lifts (larger, clearer) over about a quarter
 *   of a second.
 * - Drag: the lens tracks the finger's horizontal position, wherever the finger goes on the screen.
 *   Crossing into another cell selects it at once, so the page changes while the finger is still down.
 * - Release: the lens settles on the selected cell and drops back into the bar.
 *
 * Every cell is drawn in two coincident layers (see `LiquidLensItem.render`). The lens shows the
 * coloured layer inside its own outline and the bar shows the muted layer outside it.
 */
export function LiquidLensBar({ items, ariaLabel, cellClassName, className }: LiquidLensBarProps) {
	const reduced = useReducedMotion();
	const trackRef = useRef<HTMLUListElement>(null);
	const cellRefs = useRef<(HTMLLIElement | null)[]>([]);
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const selectedIndex = Math.max(
		0,
		items.findIndex((item) => item.selected),
	);
	const [ready, setReady] = useState(false);
	const [lifted, setLifted] = useState(false);
	const drag = useRef<DragState | null>(null);

	const rawX = useMotionValue(0);
	const rawWidth = useMotionValue(0);
	const rawLift = useMotionValue(1);
	const trackWidth = useMotionValue(0);
	const springX = useSpring(rawX, reduced ? INSTANT : GLIDE_SPRING);
	const springWidth = useSpring(rawWidth, reduced ? INSTANT : GLIDE_SPRING);
	const lift = useSpring(rawLift, reduced ? INSTANT : PRESS_SPRING);
	const contentX = useTransform(springX, (value) => -value);

	useEffect(() => {
		rawLift.set(lifted ? PRESS_LIFT : 1);
	}, [lifted, rawLift]);

	const measureIndex = useCallback(
		(index: number) => {
			const track = trackRef.current;
			const cell = cellRefs.current[index];
			if (!track || !cell) return null;
			const trackRect = track.getBoundingClientRect();
			const cellRect = cell.getBoundingClientRect();
			if (!(trackRect.width > 0) || !(cellRect.width > 0)) return null;
			trackWidth.set(trackRect.width);
			return {
				left: Number.isFinite(cellRect.left) && Number.isFinite(trackRect.left) ? cellRect.left - trackRect.left : 0,
				width: cellRect.width,
			};
		},
		[trackWidth],
	);

	const settleOn = useCallback(
		(index: number, jump: boolean) => {
			const box = measureIndex(index);
			if (!box) return;
			if (jump) {
				rawX.jump(box.left);
				rawWidth.jump(box.width);
				springX.jump(box.left);
				springWidth.jump(box.width);
				setReady(true);
			} else {
				rawX.set(box.left);
				rawWidth.set(box.width);
			}
		},
		[measureIndex, rawWidth, rawX, springWidth, springX],
	);

	// At rest the lens sits on the selected cell; a drag in progress owns its position.
	useLayoutEffect(() => {
		if (drag.current?.moved) return;
		settleOn(selectedIndex, !ready);
	}, [ready, selectedIndex, settleOn]);

	useEffect(() => {
		const track = trackRef.current;
		if (!track || typeof ResizeObserver !== "function") return;
		const observer = new ResizeObserver(() => {
			if (drag.current?.moved) return;
			settleOn(selectedIndex, true);
		});
		observer.observe(track);
		return () => observer.disconnect();
	}, [selectedIndex, settleOn]);

	const indexAtClientX = (clientX: number) => {
		const count = itemsRef.current.length;
		for (let index = 0; index < count; index++) {
			const cell = cellRefs.current[index];
			if (cell && clientX < cell.getBoundingClientRect().right) return index;
		}
		const track = trackRef.current;
		return track && clientX < track.getBoundingClientRect().left ? 0 : count - 1;
	};

	const onPointerDown = (event: PointerEvent<HTMLUListElement>) => {
		if (event.button !== 0) return;
		const index = indexAtClientX(event.clientX);
		const track = trackRef.current;
		const box = measureIndex(index);
		if (!track || !box) return;
		const offset = event.clientX - track.getBoundingClientRect().left - box.left;
		drag.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			grab: Math.max(-0.5, Math.min(0.5, offset / box.width - 0.5)),
			moved: false,
			pressedIndex: index,
			currentIndex: index,
		};
		rawX.set(box.left);
		rawWidth.set(box.width);
		setLifted(true);
		// Captured from the first touch: the lens keeps following the finger above the bar. Capture is
		// an enhancement, so a host whose pointer it cannot capture still gets the whole gesture.
		try {
			event.currentTarget.setPointerCapture(event.pointerId);
		} catch {
			// No capture: the lens follows while the finger stays over the bar.
		}
	};

	const onPointerMove = (event: PointerEvent<HTMLUListElement>) => {
		const state = drag.current;
		if (!state || state.pointerId !== event.pointerId) return;
		if (!state.moved) {
			if (Math.abs(event.clientX - state.startX) < DRAG_THRESHOLD) return;
			state.moved = true;
		}
		const track = trackRef.current;
		if (!track) return;
		const trackRect = track.getBoundingClientRect();
		const index = indexAtClientX(event.clientX);
		const box = measureIndex(index);
		if (box) {
			const ideal = event.clientX - trackRect.left - (state.grab + 0.5) * box.width;
			const maxLeft = Math.max(0, trackRect.width - box.width);
			rawX.set(ideal < 0 ? ideal * EDGE_DAMPING : ideal > maxLeft ? maxLeft + (ideal - maxLeft) * EDGE_DAMPING : ideal);
			rawWidth.set(box.width);
		}
		if (index !== state.currentIndex) {
			// The finger crossed into another cell: that page shows now, not on release.
			state.currentIndex = index;
			const item = itemsRef.current[index];
			if (item) {
				shellHaptic("selection");
				item.onSelect();
			}
		}
	};

	const finishDrag = (event: PointerEvent<HTMLUListElement>, commit: boolean) => {
		const state = drag.current;
		if (!state || state.pointerId !== event.pointerId) return;
		drag.current = null;
		setLifted(false);
		if (state.moved) {
			// A crossing that did not take (the page refused it) puts the lens back on what is selected.
			settleOn(itemsRef.current[state.currentIndex]?.selected ? state.currentIndex : selectedIndex, false);
			return;
		}
		if (commit) {
			const item = itemsRef.current[state.pressedIndex];
			if (item) {
				// Tapping the cell already shown is still a request to go there: a list scrolled away
				// comes back, and the page decides. Selection haptics stay for real changes only.
				if (!item.selected) shellHaptic("selection");
				item.onSelect();
			}
		}
		settleOn(commit ? state.pressedIndex : selectedIndex, false);
	};

	// The lens' own outline in the track's coordinates; the two layers are cut along it (shell-chrome.css).
	const lensStart = useTransform([springX, springWidth, lift], ([x, w, s]: number[]) => {
		const width = (w ?? 0) * (s ?? 1);
		return `${(x ?? 0) + (w ?? 0) / 2 - width / 2}px`;
	});
	const lensEnd = useTransform([springX, springWidth, lift], ([x, w, s]: number[]) => {
		const width = (w ?? 0) * (s ?? 1);
		return `${(x ?? 0) + (w ?? 0) / 2 + width / 2}px`;
	});

	return (
		<motion.nav
			aria-label={ariaLabel}
			data-liquid-lens-bar
			data-lifted={lifted || undefined}
			// A motion element: plain React cannot write a MotionValue into a CSS variable, and both
			// the bar's glass and the muted layer are cut along these two values.
			style={{ "--lens-start": lensStart, "--lens-end": lensEnd } as Record<string, unknown>}
			className={cn(
				"pointer-events-auto relative mx-auto mb-[var(--spacing-2)] w-full max-w-[var(--width-form)] rounded-[var(--radius-full)] p-[var(--spacing-1)]",
				className,
			)}
		>
			<LiquidGlassSvgDefs />
			{/* The glass is a sibling, not an ancestor, of the lens: a nested backdrop-filter would only see
			    the bar's own pixels instead of the page behind it. */}
			<span
				aria-hidden="true"
				data-liquid-glass
				className="glass-pill pointer-events-none absolute inset-0 rounded-[var(--radius-full)]"
			/>
			<div className="relative">
				<ul
					ref={trackRef}
					data-liquid-track
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={(event) => finishDrag(event, true)}
					onPointerCancel={(event) => finishDrag(event, false)}
					className="relative z-10 flex h-[var(--tabbar-height)] touch-none items-stretch gap-[var(--spacing-1)] select-none [-webkit-touch-callout:none]"
				>
					{items.map((item, index) => (
						<li
							key={item.id}
							ref={(node) => {
								cellRefs.current[index] = node;
							}}
							data-liquid-cell={index}
							className={cn("min-w-0 flex-1", item.className)}
						>
							<button
								type="button"
								aria-label={item.label}
								aria-current={item.selected ? "page" : undefined}
								onClick={(event) => {
									// A pointer's click follows its pointer events, which already decided;
									// detail 0 is the keyboard's Enter or Space, or a scripted click.
									if (event.detail !== 0) return;
									if (!item.selected) shellHaptic("selection");
									item.onSelect();
								}}
								className={cn(
									"flex size-full touch-manipulation items-center justify-center rounded-[var(--radius-full)]",
									"focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]",
									cellClassName,
								)}
							>
								{item.render("base")}
							</button>
						</li>
					))}
				</ul>
				{ready ? (
					<motion.span
						aria-hidden="true"
						data-liquid-lens
						style={{ x: springX, width: springWidth, scale: lift }}
						className="glass-lens pointer-events-none absolute inset-y-0 start-0 z-20 overflow-hidden rounded-[var(--radius-full)]"
					>
						{/* The coloured layer, slid under the lens and scaled with it. */}
						<motion.span
							data-liquid-layer="lens"
							style={{ x: contentX, width: trackWidth }}
							className="absolute inset-y-0 start-0 flex items-stretch gap-[var(--spacing-1)]"
						>
							{items.map((item) => (
								<span key={item.id} className={cn("min-w-0 flex-1", item.className)}>
									<span className={cn("flex size-full items-center justify-center", cellClassName)}>
										{item.render("lens")}
									</span>
								</span>
							))}
						</motion.span>
					</motion.span>
				) : null}
			</div>
		</motion.nav>
	);
}
