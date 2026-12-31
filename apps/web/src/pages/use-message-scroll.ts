import type { RowRendering } from "@yonder/chat-model";
import type { Message } from "@yonder/protocol";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { isAtEnd, isLatestAway, messageArrivals } from "./message-scroll-rules.ts";

function dockSize(scroll: HTMLElement) {
	const preset = scroll.closest("[data-shell-frame]")?.parentElement?.nextElementSibling;
	if (preset?.hasAttribute("data-preset-composer"))
		return { height: preset.getBoundingClientRect().height, overlay: false };
	const panel = scroll.closest("main");
	const dock = panel?.hasAttribute("data-mobile-root-surface")
		? panel.closest(".yonder-chrome")?.querySelector(":scope > [data-mobile-dock-root]")
		: panel?.querySelector(":scope > :is([data-mobile-dock], [data-native-composer])");
	const overlay =
		document.documentElement.dataset.nativeMobile === "true" ||
		dock?.hasAttribute("data-mobile-dock-floating") === true;
	// On phones the padding is applied by the dock's own observer. Read the applied inset
	// so we see the range change on the same frame, even if the dock already changed size earlier.
	const height = dock
		? overlay
			? parseFloat(getComputedStyle(scroll).paddingBottom)
			: dock.getBoundingClientRect().height
		: 0;
	return { height, overlay };
}

/** The first message starting below the sticky header, or the long message filling the viewport. */
function readingAnchor(scroll: HTMLElement, rows: NodeListOf<HTMLElement>) {
	const top = scroll.getBoundingClientRect().top;
	const start = top + (parseFloat(getComputedStyle(scroll).paddingTop) || 0);
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (rows.item(mid).getBoundingClientRect().top < start) lo = mid + 1;
		else hi = mid;
	}
	const next = rows[lo];
	const row = next && next.getBoundingClientRect().top < top + scroll.clientHeight ? next : rows[lo - 1];
	return row && { row, offset: row.getBoundingClientRect().top - top };
}

type ScrollState = {
	atBottom: boolean;
	isJumping: boolean;
	settled: readonly Message[] | undefined;
	showLatest: boolean;
	newCount: number;
	firstNewId: string | undefined;
};

function watchMessages(
	scroll: HTMLElement,
	bottom: HTMLElement,
	log: HTMLElement,
	report: (state: ScrollState) => void,
) {
	let follow = true;
	let endTolerance: number | undefined;
	let paused = false;
	let pressed = false;
	let position = scroll.scrollTop;
	let retainedSpace = 0;
	let dock = dockSize(scroll);
	let rows: NodeListOf<HTMLElement> | undefined;
	let anchor: ReturnType<typeof readingAnchor>;
	let layout: { windowHeight: number; logWidth: number; logHeight: number } | undefined;
	let items: readonly Message[] | undefined;
	let firstOffset: number | undefined;
	let height = 0;
	let pending = new Set<string>();
	let endVisible = typeof IntersectionObserver === "undefined";
	let motion: "incoming" | "jump" | undefined;
	let frame = 0;
	let interrupted = false;
	let state: ScrollState | undefined;

	function row(id: string | undefined) {
		if (!id || !globalThis.CSS?.escape) return null;
		return log.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
	}
	function offset(id: string | undefined) {
		const target = row(id);
		return target
			? target.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop
			: undefined;
	}
	function canFitNewMessages() {
		const first = offset(pending.values().next().value);
		const top = parseFloat(getComputedStyle(scroll).paddingTop) || 0;
		return first === undefined || first >= scroll.scrollHeight - retainedSpace - scroll.clientHeight + top;
	}

	function measure() {
		const atBottom = isAtEnd(scroll);
		const isJumping = motion === "jump";
		const settled = !motion && endVisible && isAtEnd(scroll, 1) ? items : undefined;
		if (settled) pending.clear();
		else if (pending.size && motion !== "incoming") {
			const style = getComputedStyle(scroll);
			const height = scroll.clientHeight - (parseFloat(style.paddingBottom) || 0);
			const end = scroll.getBoundingClientRect().top + height;
			const half = (height - (parseFloat(style.paddingTop) || 0)) / 2;
			// A reader can pass several new rows in a single frame, or land halfway through a long one.
			for (const id of pending) {
				const rect = row(id)?.getBoundingClientRect();
				if (!rect?.height || Math.min(rect.bottom, rect.top + half) > end) break;
				pending.delete(id);
			}
		}
		const newCount = motion === "incoming" ? 0 : pending.size;
		const firstNewId = newCount ? pending.values().next().value : undefined;
		const showLatest =
			motion !== "incoming" &&
			(newCount > 0 || isLatestAway(scroll) || (follow && !atBottom) || (interrupted && !isAtEnd(scroll, 1)));
		if (
			state?.atBottom === atBottom &&
			state.isJumping === isJumping &&
			state.settled === settled &&
			state.showLatest === showLatest &&
			state.newCount === newCount &&
			state.firstNewId === firstNewId
		)
			return;
		state = { atBottom, isJumping, settled, showLatest, newCount, firstNewId };
		report(state);
	}

	function retainSpace(pixels: number) {
		if (retainedSpace === pixels) return;
		retainedSpace = pixels;
		if (pixels) scroll.style.setProperty("--message-scroll-retained-space", `${pixels}px`);
		else scroll.style.removeProperty("--message-scroll-retained-space");
	}
	function writePosition(top: number) {
		scroll.scrollTop = top;
		position = scroll.scrollTop;
	}
	function stop() {
		cancelAnimationFrame(frame);
		motion = undefined;
	}
	function move(transition?: "incoming" | "jump", top?: number, onArrive?: () => void) {
		stop();
		follow = top === undefined;
		interrupted = false;
		anchor = undefined;
		if (follow) retainSpace(0);
		const destination = () => Math.max(0, Math.min(top ?? Infinity, scroll.scrollHeight - scroll.clientHeight));
		// Production CSS can shorten 200ms to .2s. The same tokens go to zero for reduced motion.
		const token = transition
			? getComputedStyle(scroll)
					.getPropertyValue(transition === "incoming" ? "--duration-base" : "--duration-slow")
					.trim()
			: "";
		const duration = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
		function finish() {
			motion = undefined;
			if (top !== undefined) follow = isAtEnd(scroll, 1);
			onArrive?.();
			measure();
		}
		if (duration > 0 && Math.abs(destination() - position) > 1) {
			motion = transition;
			const start = performance.now();
			let remaining = 1;
			// A stream or a late image changes the destination, never the deadline.
			function step(now: number) {
				const next = Math.max(0, 1 - Math.max(0, now - start) / duration) ** 2;
				writePosition(position + (destination() - position) * (1 - next / remaining));
				remaining = next;
				if (!next) return finish();
				frame = requestAnimationFrame(step);
				measure();
			}
			frame = requestAnimationFrame(step);
			measure();
		} else {
			writePosition(destination());
			// WebKit can apply a same-frame jump against the old range.
			if (follow && !isAtEnd(scroll, 1))
				frame = requestAnimationFrame(() => {
					writePosition(destination());
					measure();
				});
			finish();
		}
	}
	const naturalEnd = () => Math.max(0, scroll.scrollHeight - scroll.clientHeight - retainedSpace);
	const syncDock = () => {
		const next = dockSize(scroll);
		if (next.height === dock.height && next.overlay === dock.overlay) return false;
		dock = next;
		const top = position;
		// A growing dock can clip the end until the reader scrolls down. When it shrinks, keep
		// just enough scroll range for the current position to survive the browser's clamp.
		const range = scroll.scrollHeight - scroll.clientHeight;
		let reserve = top > 0 ? top - range + retainedSpace : 0;
		if (top > 0 && range <= 0 && log.parentElement) {
			// If all messages fit, some of the reserve first fills the flex column's existing gap.
			const padding =
				parseFloat(getComputedStyle(scroll).paddingBottom) +
				parseFloat(getComputedStyle(log.parentElement).paddingBottom);
			reserve = top + Math.max(0, scroll.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom - padding);
		}
		retainSpace(Math.max(0, Math.ceil(reserve)));
		if (retainedSpace && scroll.scrollTop !== top) writePosition(top);
		return true;
	};

	function rememberLayout() {
		height = scroll.scrollHeight - retainedSpace;
		firstOffset = offset(items?.[0]?.id);
	}
	function onScroll(event: Event) {
		// A clamp can dispatch a scroll event before the resize observer runs.
		const dockChanged = syncDock();
		const moved = scroll.scrollTop !== position;
		position = scroll.scrollTop;
		if (position <= naturalEnd()) retainSpace(0);
		const target = event instanceof CustomEvent ? event.detail?.messageTarget : undefined;
		if (target instanceof HTMLElement && log.contains(target)) {
			stop();
			follow = false;
			anchor = { row: target, offset: target.getBoundingClientRect().top - scroll.getBoundingClientRect().top };
		} else if (!dockChanged && moved && (!layout || log.offsetWidth === layout.logWidth)) {
			// Our own writes already recorded their actual (possibly rounded) position.
			interrupted ||= Boolean(motion);
			stop();
			follow = !pressed && isAtEnd(scroll, interrupted ? 1 : endTolerance);
			if (follow) {
				interrupted = false;
				anchor = undefined;
			} else {
				rows ??= log.querySelectorAll<HTMLElement>("[data-message-id]");
				anchor = readingAnchor(scroll, rows);
			}
		}
		measure();
	}
	function interrupt() {
		interrupted ||= Boolean(motion);
		stop();
		follow = false;
		measure();
	}
	function resumeAtEnd() {
		// A tap or a wheel at the limit may never dispatch a scroll event.
		if (!follow && isAtEnd(scroll, 1)) {
			interrupted = false;
			follow = true;
		}
	}
	function gesture() {
		pressed = false;
		interrupt();
		frame = requestAnimationFrame(resumeAtEnd);
	}
	function press() {
		pressed = true;
		interrupt();
	}
	function release(event: Event) {
		if (!pressed) return;
		pressed = false;
		// A button can expand the row on click, just after pointerup.
		if (event.target instanceof Element && event.target.closest("button")) frame = requestAnimationFrame(resumeAtEnd);
		else resumeAtEnd();
	}
	const listeners = new AbortController();
	const options = { passive: true, signal: listeners.signal };
	scroll.addEventListener("scroll", onScroll, options);
	scroll.addEventListener("wheel", gesture, options);
	for (const event of ["pointerdown", "touchstart", "touchmove"]) scroll.addEventListener(event, press, options);
	for (const event of ["pointerup", "pointercancel", "touchend", "touchcancel"])
		window.addEventListener(event, release, options);
	window.addEventListener(
		"keydown",
		(event) => {
			// The return control can still own focus outside the viewport.
			if (!motion && !pressed && !(event.target instanceof Node && scroll.contains(event.target))) return;
			if (event.target instanceof Element && event.target.closest("textarea, input, [contenteditable]")) return;
			const activatingButton = event.key === "Enter" && event.target instanceof HTMLButtonElement;
			if (activatingButton || ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key))
				gesture();
		},
		options,
	);

	const observer = new ResizeObserver(() => {
		syncDock();
		const next = {
			windowHeight: scroll.clientHeight + (dock.overlay ? 0 : dock.height),
			logWidth: log.offsetWidth,
			logHeight: log.offsetHeight,
		};
		const reflow = layout && next.logWidth !== layout.logWidth && next.logWidth > 0;
		const changed =
			!layout ||
			Math.abs(next.windowHeight - layout.windowHeight) > 1 ||
			next.logWidth !== layout.logWidth ||
			next.logHeight !== layout.logHeight;
		layout = next;
		if (changed && follow && !paused && !motion) move();
		else if (reflow && anchor?.row.isConnected) {
			const offset = anchor.row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
			writePosition(scroll.scrollTop + offset - anchor.offset);
		} else if (scroll.scrollTop <= naturalEnd()) retainSpace(0);
		rememberLayout();
		measure();
	});
	observer.observe(scroll);
	observer.observe(log);
	const intersection =
		typeof IntersectionObserver === "undefined"
			? null
			: new IntersectionObserver(([entry]) => {
					endVisible = Boolean(entry?.isIntersecting);
					measure();
				});
	intersection?.observe(bottom);

	function update(
		next: readonly Message[] | undefined,
		selfId: string | undefined,
		selecting: boolean,
		tolerance: number | undefined,
		support?: RowRendering,
	) {
		endTolerance = tolerance;
		const previous = items;
		items = next;
		rows = undefined;
		if (paused && !selecting) resumeAtEnd();
		paused = selecting;
		if (paused) interrupt();
		const arrivals =
			previous?.length && next?.length ? messageArrivals(previous, next, pending, selfId, support) : undefined;
		pending = arrivals?.pending ?? new Set<string>();
		if (!paused && (arrivals?.own || (!previous && follow))) move();
		else if (follow && !paused && !motion) {
			if (arrivals?.incoming) move("incoming");
			else if (scroll.scrollHeight - retainedSpace !== height) move();
		} else if (previous?.length && previous[0]?.id !== next?.[0]?.id) {
			// Anchor to the old first message even when a live reply and history render together.
			const currentOffset = offset(previous[0]?.id);
			if (firstOffset !== undefined && currentOffset !== undefined)
				writePosition(position + currentOffset - firstOffset);
			else if (previous.at(-1)?.id === next?.at(-1)?.id)
				writePosition(scroll.scrollTop + scroll.scrollHeight - retainedSpace - height);
		}
		rememberLayout();
		measure();
	}
	return {
		update,
		canFitNewMessages,
		jumpToLatest: () => move("jump"),
		scrollToMessage: (top: number, onArrive: () => void) => move("jump", top, onArrive),
		dispose() {
			stop();
			listeners.abort();
			observer.disconnect();
			intersection?.disconnect();
			retainSpace(0);
		},
	};
}

/** A single owner per viewport coordinates gestures, layout changes, and message updates. */
export function useMessageScroll(
	conversationId: string | null,
	items: readonly Message[] | undefined,
	loadEarlier?: () => void,
	selfId?: string | undefined,
	hasLeadingContent = false,
	endTolerance?: number,
	selecting = false,
	support?: RowRendering,
) {
	const bottom = useRef<HTMLDivElement>(null);
	const active = useRef<ReturnType<typeof watchMessages> | null>(null);
	const [state, setState] = useState<ScrollState>();
	const requestedAtTop = useRef<{ height: number; logHeight: number } | null>(null);
	const lastWheel = useRef(-Infinity);
	const hasItems = Boolean(items?.length);
	const hasContent = hasItems || hasLeadingContent;
	const viewport = useCallback(() => bottom.current?.closest<HTMLElement>(".overflow-y-auto"), []);
	const viewUncovered = useCallback(() => {
		const scroll = viewport();
		return Boolean(scroll && !scroll.closest("[inert], [hidden], [aria-hidden=true]"));
	}, [viewport]);
	useLayoutEffect(() => {
		requestedAtTop.current = null;
		const scroll = viewport();
		const log = bottom.current?.parentElement;
		if (!conversationId || !hasContent || !scroll || !bottom.current || !log) {
			setState(undefined);
			return;
		}
		const owner = watchMessages(scroll, bottom.current, log, setState);
		active.current = owner;
		return () => {
			owner.dispose();
			active.current = null;
		};
	}, [conversationId, hasContent, viewport]);
	useLayoutEffect(() => {
		if (conversationId && hasContent) active.current?.update(items, selfId, selecting, endTolerance, support);
	}, [conversationId, endTolerance, hasContent, items, selecting, selfId, support]);

	useLayoutEffect(() => {
		const scroll = viewport();
		if (!conversationId || !hasItems || !scroll) return;
		const loadAtTop = () => {
			if (scroll.scrollTop > 2) {
				requestedAtTop.current = null;
				return;
			}
			if (!loadEarlier || !scroll.clientHeight || scroll.closest("[inert], [hidden], [aria-hidden=true]")) return;
			// A response can advance the cursor without adding visible rows. Re-enabling pagination
			// while still pinned must not count as another trip to the top.
			const last = requestedAtTop.current;
			const height = scroll.scrollHeight;
			const logHeight = bottom.current?.parentElement?.offsetHeight ?? 0;
			if (last && height <= last.height && logHeight <= last.logHeight) return;
			requestedAtTop.current = { height, logHeight };
			loadEarlier();
		};
		// A short page cannot scroll away to re-arm. Allow a fresh upward gesture, once per
		// touch or wheel burst, even if the previous page contained only hidden messages.
		const retryShortPage = () => {
			if (!loadEarlier || !requestedAtTop.current || scroll.scrollHeight > scroll.clientHeight + 2) return;
			requestedAtTop.current = null;
			loadAtTop();
		};
		const onWheel = (event: WheelEvent) => {
			const fresh = event.timeStamp - lastWheel.current > 200;
			lastWheel.current = event.timeStamp;
			if (fresh && event.deltaY < 0) retryShortPage();
		};
		let touchStart: number | undefined;
		const onTouchStart = (event: TouchEvent) => {
			touchStart = event.touches[0]?.clientY;
		};
		const onTouchMove = (event: TouchEvent) => {
			if (touchStart !== undefined && (event.touches[0]?.clientY ?? 0) > touchStart) {
				touchStart = undefined;
				retryShortPage();
			}
		};
		scroll.addEventListener("scroll", loadAtTop, { passive: true });
		scroll.addEventListener("wheel", onWheel, { passive: true });
		scroll.addEventListener("touchstart", onTouchStart, { passive: true });
		scroll.addEventListener("touchmove", onTouchMove, { passive: true });
		loadAtTop();
		return () => {
			scroll.removeEventListener("scroll", loadAtTop);
			scroll.removeEventListener("wheel", onWheel);
			scroll.removeEventListener("touchstart", onTouchStart);
			scroll.removeEventListener("touchmove", onTouchMove);
		};
	}, [conversationId, hasItems, loadEarlier, viewport]);

	return {
		bottom,
		viewport,
		showLatest: state?.showLatest ?? false,
		newCount: state?.newCount ?? 0,
		firstNewId: state?.firstNewId,
		atBottom: state?.atBottom ?? false,
		isJumping: state?.isJumping ?? false,
		// An effect from the previous render must never mark a newly appended row as read.
		atLatest: Boolean(items && state?.settled === items),
		viewUncovered,
		canFitNewMessages: useCallback(() => active.current?.canFitNewMessages() ?? true, []),
		jumpToLatest: useCallback(() => active.current?.jumpToLatest(), []),
		scrollToMessage: useCallback(
			(top: number, onArrive: () => void) => active.current?.scrollToMessage(top, onArrive),
			[],
		),
	};
}
