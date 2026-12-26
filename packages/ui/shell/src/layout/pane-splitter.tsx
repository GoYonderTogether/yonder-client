import { cn } from "@yonder/ui-components";
import type { KeyboardEvent, PointerEvent } from "react";
import { useCallback, useEffect, useRef } from "react";

export interface PaneSplitterProps {
	width: number;
	min: number;
	max: number;
	onResize: (width: number) => void;
	label: string;
	onDragChange?: (dragging: boolean) => void;
	onReset?: () => void;
	collapse?: { at: number; run: () => void } | undefined;
	edge?: "start" | "end";
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

/** Captured pointer dragging and keyboard resizing share the same width bounds. */
export function PaneSplitter({
	width,
	min,
	max,
	onResize,
	label,
	onDragChange,
	onReset,
	collapse,
	edge = "end",
}: PaneSplitterProps) {
	const direction = edge === "end" ? 1 : -1;
	const drag = useRef<{
		x: number;
		width: number;
		pointer: number;
		element: HTMLDivElement;
	} | null>(null);

	const finish = useCallback(
		(restore: boolean) => {
			const current = drag.current;
			if (!current) return;
			drag.current = null;
			if (restore) onResize(current.width);
			onDragChange?.(false);
			if (current.element.hasPointerCapture(current.pointer)) current.element.releasePointerCapture(current.pointer);
		},
		[onResize, onDragChange],
	);

	useEffect(() => {
		const onEscape = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || !drag.current) return;
			event.preventDefault();
			event.stopPropagation();
			finish(true);
		};
		window.addEventListener("keydown", onEscape, true);
		return () => {
			window.removeEventListener("keydown", onEscape, true);
			const current = drag.current;
			if (!current) return;
			drag.current = null;
			if (current.element.hasPointerCapture(current.pointer)) current.element.releasePointerCapture(current.pointer);
			onDragChange?.(false);
		};
	}, [finish, onDragChange]);

	const move = (event: PointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current || current.pointer !== event.pointerId) return;
		const requested = current.width + direction * (event.clientX - current.x);
		// A bound limits the pointer's position; no animation is queued to move it after release.
		onResize(clamp(requested, min, max));
		if (collapse && requested < collapse.at) {
			finish(false);
			collapse.run();
		}
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const step = event.shiftKey ? 48 : 16;
		if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter"].includes(event.key)) finish(false);
		if (event.key === "ArrowLeft") onResize(clamp(width - direction * step, min, max));
		else if (event.key === "ArrowRight") onResize(clamp(width + direction * step, min, max));
		else if (event.key === "Home") onResize(min);
		else if (event.key === "End") onResize(max);
		else if (event.key === "Enter") onReset?.();
		else return;
		event.preventDefault();
	};

	return (
		// biome-ignore lint/a11y/useSemanticElements: a separator with a value is not a native input.
		<div
			role="separator"
			data-layout-splitter={edge}
			aria-orientation="vertical"
			aria-label={label}
			aria-valuemin={min}
			aria-valuemax={max}
			aria-valuenow={width}
			tabIndex={0}
			onPointerDown={(event) => {
				if (event.button !== 0 || drag.current) return;
				event.preventDefault();
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = {
					x: event.clientX,
					width,
					pointer: event.pointerId,
					element: event.currentTarget,
				};
				onDragChange?.(true);
			}}
			onPointerMove={move}
			onPointerUp={(event) => {
				if (drag.current?.pointer !== event.pointerId) return;
				move(event);
				finish(false);
			}}
			// The browser can interrupt a drag; only an explicit Escape rolls it back.
			onPointerCancel={(event) => {
				if (drag.current?.pointer === event.pointerId) finish(false);
			}}
			onLostPointerCapture={(event) => {
				if (drag.current?.pointer === event.pointerId) finish(false);
			}}
			onDoubleClick={() => {
				finish(false);
				onReset?.();
			}}
			onKeyDown={handleKeyDown}
			className={cn(
				"group absolute inset-y-0 z-40 touch-none cursor-col-resize select-none outline-none",
				// The painted card edges sit one workspace inset away from the dock edges.
				edge === "end"
					? "-end-[calc(var(--spacing-2)+var(--spacing-1))] w-[var(--spacing-2)]"
					: "-start-[var(--spacing-2)] w-[calc(var(--spacing-2)*2+var(--spacing-1))]",
			)}
		>
			<span
				className={cn(
					"pointer-events-none absolute inset-y-0 w-px bg-transparent transition-colors duration-[var(--duration-fast)] group-hover:bg-[var(--color-border-strong)] group-active:bg-[var(--color-border-control)] group-focus-visible:w-0.5 group-focus-visible:bg-[var(--focus-color)] forced-colors:group-focus-visible:forced-color-adjust-none",
					edge === "end" ? "start-[var(--spacing-1)]" : "start-[calc(var(--spacing-2)*2)]",
				)}
			/>
		</div>
	);
}
