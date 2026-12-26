import { useCallback, useState } from "react";
import { flushSync } from "react-dom";

type Placeholder = { height: number; text: string };
type Render = (placeholder: Placeholder | null) => void;
const windows = new WeakMap<HTMLElement, ReturnType<typeof observeMessages>>();

function observeMessages(scroll: HTMLElement) {
	const rows = new Map<HTMLElement, Render>();
	let finding = false;
	const observer = new IntersectionObserver(
		(entries) => {
			if (finding) return;
			const selection = window.getSelection();
			for (const { target, isIntersecting, boundingClientRect } of entries) {
				const row = target as HTMLElement;
				const render = rows.get(row);
				if (!render) continue;
				if (isIntersecting) {
					render(null);
					continue;
				}
				// Only replace a standalone, measured text bubble. Never detach an interaction,
				// attachment, selected range, expanded reply or keyboard focus.
				if (
					!boundingClientRect.height ||
					row.childElementCount !== 1 ||
					!row.firstElementChild?.matches(".message-bubble") ||
					row.matches(":focus-within, [data-message-highlighted], [data-long-press]") ||
					(!selection?.isCollapsed && selection?.containsNode(row, true)) ||
					row.querySelector(
						"a, input, textarea, audio, video, details, [contenteditable], button:not(.message-quick-action), [data-long-message-control]",
					)
				)
					continue;
				const text = row.querySelector(".message-content")?.textContent;
				if (text) render({ height: boundingClientRect.height, text });
			}
		},
		{ root: scroll, rootMargin: `${scroll.clientHeight * 2}px 0px` },
	);
	function restore() {
		observer.disconnect();
		flushSync(() => {
			for (const render of rows.values()) render(null);
		});
	}
	function resume() {
		if (!finding) return;
		finding = false;
		for (const row of rows.keys()) observer.observe(row);
	}
	function keyDown(event: KeyboardEvent) {
		if (event.key === "Escape") resume();
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && !finding) {
			finding = true;
			restore();
		}
	}
	// A different wrapping width invalidates the measurements. Mount before the scroll
	// anchor is remeasured, then let IntersectionObserver capture the new heights.
	let width = scroll.clientWidth;
	const resize = new ResizeObserver(() => {
		if (finding || width === scroll.clientWidth || !scroll.clientWidth) return;
		width = scroll.clientWidth;
		restore();
		for (const row of rows.keys()) observer.observe(row);
	});
	resize.observe(scroll);
	document.addEventListener("keydown", keyDown, true);
	document.addEventListener("pointerdown", resume, true);
	return {
		rows,
		add(row: HTMLElement, render: Render) {
			rows.set(row, render);
			if (!finding) observer.observe(row);
			return () => {
				observer.unobserve(row);
				rows.delete(row);
				if (rows.size) return;
				observer.disconnect();
				resize.disconnect();
				document.removeEventListener("keydown", keyDown, true);
				document.removeEventListener("pointerdown", resume, true);
				windows.delete(scroll);
			};
		},
	};
}

export function revealMessageRow(row: HTMLElement) {
	if (!row.hasAttribute("data-message-placeholder")) return;
	const scroll = row.closest<HTMLElement>("[data-conversation-scroll]");
	const render = scroll && windows.get(scroll)?.rows.get(row);
	if (render) flushSync(() => render(null));
}

export function useMessageWindow(body: string | undefined) {
	const [placeholder, setPlaceholder] = useState<Placeholder | null>(null);
	const ref = useCallback(
		(row: HTMLElement | null) => {
			if (!row || !body || typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined") return;
			const scroll = row.closest<HTMLElement>("[data-conversation-scroll]");
			if (!scroll) return;
			let group = windows.get(scroll);
			if (!group) {
				group = observeMessages(scroll);
				windows.set(scroll, group);
			}
			const remove = group.add(row, setPlaceholder);
			return () => {
				remove();
				setPlaceholder(null);
			};
		},
		[body],
	);
	return { ref: body ? ref : undefined, placeholder: body ? placeholder : null };
}
