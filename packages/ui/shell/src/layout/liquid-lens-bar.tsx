import { cn } from "@yonder/ui-components";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import type { PointerEvent, ReactNode } from "react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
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

/** The lens glides between cells; the press lift takes time, like the system's selection capsule. */
const GLIDE_SPRING = { stiffness: 460, damping: 34, mass: 0.78 };
const PRESS_SPRING = { stiffness: 380, damping: 22, mass: 0.7 };
const PRESS_LIFT = 1.16;
const DRAG_THRESHOLD = 6;
/** Past the bar's ends the lens is pulled only this share of the way, like rubber. */
const EDGE_DAMPING = 0.18;

function measure(track: HTMLUListElement) {
	return {
		bar: track.getBoundingClientRect(),
		cells: Array.from(track.children, (cell) => cell.getBoundingClientRect()),
	};
}

function indexAt(cells: DOMRect[], x: number) {
	const index = cells.findIndex((cell) => x < cell.right);
	return index < 0 ? cells.length - 1 : index;
}

interface DragState {
	bounds: ReturnType<typeof measure>;
	pointerId: number;
	startX: number;
	/** Where in the lens the finger took hold, 0 (start edge) to 1 (end edge). */
	grab: number;
	moved: boolean;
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
	const selectedIndex = Math.max(
		0,
		items.findIndex((item) => item.selected),
	);
	const [ready, setReady] = useState(false);
	const [lifted, setLifted] = useState(false);
	const drag = useRef<DragState | null>(null);

	const trackWidth = useMotionValue(0);
	const springX = useSpring(0, GLIDE_SPRING);
	const springWidth = useSpring(0, GLIDE_SPRING);
	const lift = useSpring(1, PRESS_SPRING);
	const contentX = useTransform(springX, (value) => -value);

	const position = useCallback(
		(left: number, width: number, jump = false) => {
			if (reduced || jump) {
				springX.jump(left);
				springWidth.jump(width);
			} else {
				springX.set(left);
				springWidth.set(width);
			}
		},
		[reduced, springWidth, springX],
	);

	const settleOn = useCallback(
		(index: number, jump = false) => {
			const track = trackRef.current;
			if (!track) return;
			const cell = track.children[index]?.getBoundingClientRect();
			const bar = track.getBoundingClientRect();
			if (!cell?.width || !bar.width) return;
			trackWidth.set(bar.width);
			position(cell.left - bar.left, cell.width, jump);
			setReady(true);
		},
		[position, trackWidth],
	);

	// At rest the lens sits on the selected cell; a drag in progress owns its position.
	useLayoutEffect(() => {
		if (drag.current) return;
		settleOn(selectedIndex, !ready);
	}, [ready, selectedIndex, settleOn]);

	const resize = useEffectEvent((track: HTMLUListElement) => {
		if (drag.current) {
			drag.current.bounds = measure(track);
			trackWidth.set(drag.current.bounds.bar.width);
		} else settleOn(selectedIndex, true);
	});

	useEffect(() => {
		const track = trackRef.current;
		if (!track || typeof ResizeObserver !== "function") return;
		const observer = new ResizeObserver(() => resize(track));
		observer.observe(track);
		return () => observer.disconnect();
	}, []);

	const onPointerDown = (event: PointerEvent<HTMLUListElement>) => {
		if (event.button !== 0 || drag.current) return;
		const bounds = measure(event.currentTarget);
		const index = indexAt(bounds.cells, event.clientX);
		const cell = bounds.cells[index];
		if (!cell?.width || !bounds.bar.width) return;
		drag.current = {
			bounds,
			pointerId: event.pointerId,
			startX: event.clientX,
			grab: Math.max(0, Math.min(1, (event.clientX - cell.left) / cell.width)),
			moved: false,
			currentIndex: index,
		};
		position(cell.left - bounds.bar.left, cell.width);
		if (!reduced) lift.set(PRESS_LIFT);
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
		const { cells, bar } = state.bounds;
		const index = indexAt(cells, event.clientX);
		const cell = cells[index];
		if (!cell) return;
		const ideal = event.clientX - bar.left - state.grab * cell.width;
		const edge = Math.max(0, Math.min(ideal, bar.width - cell.width));
		position(edge + (ideal - edge) * EDGE_DAMPING, cell.width);
		if (index !== state.currentIndex) {
			// The finger crossed into another cell: that page shows now, not on release.
			state.currentIndex = index;
			const item = items[index];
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
		if (reduced) lift.jump(1);
		else lift.set(1);
		const item = items[state.currentIndex];
		if (commit && !state.moved && item) {
			if (!item.selected) shellHaptic("selection");
			item.onSelect();
		}
		settleOn(commit && !state.moved ? state.currentIndex : selectedIndex);
	};

	// The lens' own outline in the track's coordinates; the two layers are cut along it (shell-chrome.css).
	const lensStart = useTransform(() => `${springX.get() + (springWidth.get() * (1 - lift.get())) / 2}px`);
	const lensEnd = useTransform(() => `${springX.get() + (springWidth.get() * (1 + lift.get())) / 2}px`);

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
					onLostPointerCapture={(event) => {
						if (event.target === event.currentTarget) finishDrag(event, false);
					}}
					className="relative z-10 flex h-[var(--tabbar-height)] touch-none items-stretch gap-[var(--spacing-1)] select-none [-webkit-touch-callout:none]"
				>
					{items.map((item, index) => (
						<li key={item.id} data-liquid-cell={index} className={cn("min-w-0 flex-1", item.className)}>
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
