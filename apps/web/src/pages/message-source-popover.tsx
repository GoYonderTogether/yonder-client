import { useDismiss } from "@yonder/ui-shell";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

// Keep the list beside its trigger in tab order. The browser's top layer lets
// it escape the transcript's scroll clipping without pushing messages around.
export function SourcePopover({
	anchor,
	children,
	id,
	labelId,
	onClose,
}: {
	anchor: RefObject<HTMLButtonElement | null>;
	children: ReactNode;
	id: string;
	labelId: string;
	onClose: () => void;
}) {
	const list = useRef<HTMLUListElement>(null);
	useDismiss(
		true,
		() => {
			onClose();
			anchor.current?.focus({ preventScroll: true });
		},
		19,
	);
	useLayoutEffect(() => {
		const button = anchor.current;
		const panel = list.current;
		if (!button || !panel) return;
		const viewport = window.visualViewport;
		const place = () => {
			const rect = button.getBoundingClientRect();
			const inset = 12;
			const gap = 6;
			const left = (viewport?.offsetLeft ?? 0) + inset;
			const top = (viewport?.offsetTop ?? 0) + inset;
			const right = left + (viewport?.width ?? window.innerWidth) - 2 * inset;
			const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * inset;
			const above = rect.top - top - gap;
			const below = bottom - rect.bottom - gap;
			panel.style.maxWidth = `${Math.max(0, right - left)}px`;
			panel.style.maxHeight = `min(42dvh, calc(12 * var(--text-caption--line-height)), ${Math.max(above, below)}px)`;
			panel.style.left = `${Math.max(left, Math.min(rect.left, right - panel.offsetWidth))}px`;
			panel.style.top = `${panel.offsetHeight <= below || below >= above ? rect.bottom + gap : rect.top - gap - panel.offsetHeight}px`;
		};
		const outside = (event: Event) => {
			const target = event.target;
			if (target instanceof Node && !button.contains(target) && !panel.contains(target)) onClose();
		};
		const selected = (event: MouseEvent) => {
			if (event.target instanceof Element && event.target.closest("a, button")) onClose();
		};
		const scroll = (event: Event) => {
			if (event.target === panel) return;
			place();
		};
		panel.showPopover?.();
		place();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
		observer?.observe(panel);
		observer?.observe(button);
		const visibility =
			typeof IntersectionObserver === "undefined"
				? null
				: new IntersectionObserver(([entry]) => {
						if (entry && !entry.isIntersecting) onClose();
					});
		visibility?.observe(button);
		panel.addEventListener("click", selected);
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("focusin", outside, true);
		document.addEventListener("scroll", scroll, true);
		window.addEventListener("resize", place);
		viewport?.addEventListener("resize", place);
		viewport?.addEventListener("scroll", place);
		return () => {
			observer?.disconnect();
			visibility?.disconnect();
			panel.removeEventListener("click", selected);
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("focusin", outside, true);
			document.removeEventListener("scroll", scroll, true);
			window.removeEventListener("resize", place);
			viewport?.removeEventListener("resize", place);
			viewport?.removeEventListener("scroll", place);
			panel.hidePopover?.();
		};
	}, [anchor, onClose]);
	return (
		<ul
			ref={list}
			popover={
				typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function"
					? "manual"
					: undefined
			}
			id={id}
			aria-labelledby={labelId}
			data-message-reference=""
			className="fixed inset-auto z-50 m-0 w-[20rem] overflow-y-auto overscroll-y-contain rounded-[var(--radius-card)] bg-[var(--color-bg-surface)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)] shadow-[var(--shadow-lg)] ring-1 ring-[var(--color-border-default)]"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: The bounded list must be keyboard-scrollable.
			tabIndex={0}
		>
			{children}
		</ul>
	);
}
