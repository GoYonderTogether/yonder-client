import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { appendedSince, isAtEnd, isLatestAway, isOwnMessage, type ScrollItem } from "./message-scroll-rules.ts";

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

/** Follow the reader's position, never the arrival rate of the response. */
export function useMessageScroll(
	conversationId: string | null,
	items: readonly ScrollItem[] | undefined,
	loadEarlier?: () => void,
	selfId?: string | undefined,
	hasLeadingContent = false,
	endTolerance?: number,
	selecting = false,
) {
	const bottom = useRef<HTMLDivElement>(null);
	const follow = useRef(true);
	const paused = useRef(selecting);
	useLayoutEffect(() => {
		paused.current = selecting;
	}, [selecting]);
	const rows = useRef<NodeListOf<HTMLElement> | null>(null);
	const scrollPosition = useRef(0);
	const requestedAtTop = useRef<{ height: number; logHeight: number } | null>(null);
	const lastWheel = useRef(-Infinity);
	const retainedSpace = useRef(0);
	const previous = useRef<{
		conversationId: string | null;
		first: string;
		last: string;
		height: number;
		scrollTop: number;
		firstOffset: number | undefined;
	} | null>(null);
	const [away, setAway] = useState(false);
	const [newCount, setNewCount] = useState(0);
	const [atLatest, setAtLatest] = useState(false);
	const [endVisible, setEndVisible] = useState(typeof IntersectionObserver === "undefined");
	const hasItems = Boolean(items?.length);
	const hasContent = Boolean(items?.length || hasLeadingContent);
	const viewport = useCallback(() => bottom.current?.closest<HTMLElement>(".overflow-y-auto"), []);
	const offsetOfMessage = useCallback((scroll: HTMLElement, id: string) => {
		if (!globalThis.CSS?.escape) return undefined;
		const message = bottom.current?.parentElement?.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
		return message
			? message.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop
			: undefined;
	}, []);
	/** Reading no longer depends on the scroll position, only on the chat not being covered by another view. */
	const viewUncovered = useCallback(() => {
		const scroll = viewport();
		return Boolean(scroll && !scroll.closest("[inert], [hidden], [aria-hidden=true]"));
	}, [viewport]);
	const measure = useCallback((scroll: HTMLElement) => {
		setAtLatest(isAtEnd(scroll));
		setAway(isLatestAway(scroll) || (follow.current && !isAtEnd(scroll)));
	}, []);
	const retainSpace = useCallback((scroll: HTMLElement, pixels: number) => {
		if (retainedSpace.current === pixels) return;
		retainedSpace.current = pixels;
		if (pixels) scroll.style.setProperty("--message-scroll-retained-space", `${pixels}px`);
		else scroll.style.removeProperty("--message-scroll-retained-space");
	}, []);
	const writePosition = useCallback((scroll: HTMLElement, top: number) => {
		scroll.scrollTop = top;
		scrollPosition.current = scroll.scrollTop;
	}, []);
	const scrollToEnd = useCallback(
		(scroll: HTMLElement) => {
			retainSpace(scroll, 0);
			writePosition(scroll, scroll.scrollHeight);
			// WebKit applies a scrollTop against the range it had, so a jump made in the same frame as a
			// layout change can land short. The next frame settles it, unless the reader took over first.
			const { height } = dockSize(scroll);
			requestAnimationFrame(() => {
				if (paused.current || !follow.current || viewport() !== scroll || dockSize(scroll).height !== height) return;
				if (!isAtEnd(scroll)) writePosition(scroll, scroll.scrollHeight);
			});
		},
		[retainSpace, viewport, writePosition],
	);
	const jumpToLatest = useCallback(() => {
		const scroll = viewport();
		if (!scroll) return;
		scrollToEnd(scroll);
		follow.current = true;
		setNewCount(0);
		measure(scroll);
	}, [measure, scrollToEnd, viewport]);

	useLayoutEffect(() => {
		requestedAtTop.current = null;
		if (!conversationId || !hasContent) return;
		const scroll = viewport();
		if (!scroll) return;
		follow.current = true;
		scrollPosition.current = scroll.scrollTop;
		previous.current = null;
		setAway(false);
		setNewCount(0);
		const log = bottom.current?.parentElement;
		let dock = dockSize(scroll);
		let anchor: ReturnType<typeof readingAnchor>;
		let layout: { windowHeight: number; logWidth: number; logHeight: number } | undefined;
		const naturalEnd = () => Math.max(0, scroll.scrollHeight - scroll.clientHeight - retainedSpace.current);
		const syncDock = () => {
			const next = dockSize(scroll);
			if (next.height === dock.height && next.overlay === dock.overlay) return false;
			dock = next;
			const top = scrollPosition.current;
			// A growing dock can clip the end until the reader scrolls down. When it shrinks, keep
			// just enough scroll range for the current position to survive the browser's clamp.
			const range = scroll.scrollHeight - scroll.clientHeight;
			let reserve = top > 0 ? top - range + retainedSpace.current : 0;
			if (top > 0 && range <= 0 && log?.parentElement) {
				// If all messages fit, some of the reserve first fills the flex column's existing gap.
				const padding =
					parseFloat(getComputedStyle(scroll).paddingBottom) +
					parseFloat(getComputedStyle(log.parentElement).paddingBottom);
				reserve =
					top + Math.max(0, scroll.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom - padding);
			}
			retainSpace(scroll, Math.max(0, Math.ceil(reserve)));
			if (retainedSpace.current && scroll.scrollTop !== top) writePosition(scroll, top);
			return true;
		};
		const onScroll = (event: Event) => {
			// A clamp can dispatch a scroll event before the resize observer runs.
			const dockChanged = syncDock();
			const top = scroll.scrollTop;
			const moved = top !== scrollPosition.current;
			scrollPosition.current = top;
			if (previous.current) previous.current.scrollTop = top;
			if (top <= naturalEnd()) retainSpace(scroll, 0);
			// Reflow can clamp the scroll range before ResizeObserver runs. That is not a user scroll.
			// An explicit jump can land during a side-panel width transition. Commit its row
			// before ResizeObserver runs instead of misclassifying the jump as a layout clamp.
			const target = event instanceof CustomEvent ? event.detail?.messageTarget : undefined;
			if (target instanceof HTMLElement && log?.contains(target)) {
				follow.current = false;
				anchor = { row: target, offset: target.getBoundingClientRect().top - scroll.getBoundingClientRect().top };
			} else if (!dockChanged && moved && log && (!layout || log.offsetWidth === layout.logWidth)) {
				follow.current = isAtEnd(scroll, endTolerance);
				if (follow.current) {
					anchor = undefined;
					setNewCount(0);
				} else {
					rows.current ??= log.querySelectorAll<HTMLElement>("[data-message-id]");
					anchor = readingAnchor(scroll, rows.current);
				}
			}
			measure(scroll);
		};
		const interrupt = () => {
			follow.current = false;
		};
		const onKeyDown = (event: KeyboardEvent) => {
			const activatingButton = event.key === "Enter" && event.target instanceof HTMLButtonElement;
			if (activatingButton || ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key))
				interrupt();
		};
		scroll.addEventListener("scroll", onScroll, { passive: true });
		scroll.addEventListener("wheel", interrupt, { passive: true });
		scroll.addEventListener("touchmove", interrupt, { passive: true });
		scroll.addEventListener("pointerdown", interrupt, { passive: true });
		scroll.addEventListener("keydown", onKeyDown);
		const observer = new ResizeObserver(() => {
			syncDock();
			const next = {
				windowHeight: scroll.clientHeight + (dock.overlay ? 0 : dock.height),
				logWidth: log?.offsetWidth ?? 0,
				logHeight: log?.offsetHeight ?? 0,
			};
			const contentResized =
				!layout ||
				Math.abs(next.windowHeight - layout.windowHeight) > 1 ||
				next.logWidth !== layout.logWidth ||
				next.logHeight !== layout.logHeight;
			const reflow = layout && next.logWidth !== layout.logWidth && next.logWidth > 0;
			layout = next;
			if (contentResized && follow.current && !paused.current) scrollToEnd(scroll);
			else if (reflow && anchor?.row.isConnected) {
				const offset = anchor.row.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
				writePosition(scroll, scroll.scrollTop + offset - anchor.offset);
			} else if (scroll.scrollTop <= naturalEnd()) retainSpace(scroll, 0);
			if (previous.current) {
				previous.current.scrollTop = scroll.scrollTop;
				previous.current.height = scroll.scrollHeight - retainedSpace.current;
				previous.current.firstOffset = offsetOfMessage(scroll, previous.current.first);
			}
			measure(scroll);
		});
		observer.observe(scroll);
		if (log) observer.observe(log);
		const intersection =
			typeof IntersectionObserver === "undefined"
				? null
				: new IntersectionObserver(([entry]) => {
						setEndVisible(Boolean(entry?.isIntersecting));
					});
		if (bottom.current) intersection?.observe(bottom.current);
		return () => {
			observer.disconnect();
			intersection?.disconnect();
			retainSpace(scroll, 0);
			scroll.removeEventListener("scroll", onScroll);
			scroll.removeEventListener("wheel", interrupt);
			scroll.removeEventListener("touchmove", interrupt);
			scroll.removeEventListener("pointerdown", interrupt);
			scroll.removeEventListener("keydown", onKeyDown);
		};
	}, [
		conversationId,
		endTolerance,
		hasContent,
		measure,
		offsetOfMessage,
		retainSpace,
		scrollToEnd,
		viewport,
		writePosition,
	]);

	useLayoutEffect(() => {
		const scroll = viewport();
		rows.current = null;
		if (!scroll || !hasContent) return;
		if (!items?.length) {
			if (follow.current) scrollToEnd(scroll);
			measure(scroll);
			return;
		}
		const old = previous.current;
		const first = items[0]?.id ?? "";
		const last = items[items.length - 1]?.id ?? "";
		const lastItem = items[items.length - 1];
		// The reader's own message is always theirs to see: bring the end into view even if they were
		// reading history above it, the way every chat app does when you send. An optimistic message
		// being replaced by the server's copy is the same message, not another one.
		const own = old?.last !== last && isOwnMessage(lastItem, selfId, old?.last);
		if (!paused.current && (follow.current || own)) {
			follow.current = true;
			scrollToEnd(scroll);
			setNewCount(0);
		} else if (old?.conversationId === conversationId && old.first !== first) {
			// Anchor to the old first message so a simultaneous live reply below it doesn't count.
			const currentOffset = offsetOfMessage(scroll, old.first);
			if (old.firstOffset !== undefined && currentOffset !== undefined) {
				writePosition(scroll, old.scrollTop + currentOffset - old.firstOffset);
			} else if (old.last === last) {
				writePosition(scroll, scroll.scrollTop + scroll.scrollHeight - retainedSpace.current - old.height);
			}
			if (old.last !== last) setNewCount((count) => count + appendedSince(items, old.last));
		} else if (old?.conversationId === conversationId && old.last !== last) {
			setNewCount((count) => count + appendedSince(items, old.last));
		}
		measure(scroll);
		previous.current = {
			conversationId,
			first,
			last,
			height: scroll.scrollHeight - retainedSpace.current,
			scrollTop: scroll.scrollTop,
			firstOffset: offsetOfMessage(scroll, first),
		};
	}, [conversationId, hasContent, items, measure, offsetOfMessage, scrollToEnd, selfId, viewport, writePosition]);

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
		showLatest: away || newCount > 0,
		newCount,
		atBottom: atLatest,
		atLatest: atLatest && endVisible,
		viewUncovered,
		jumpToLatest,
	};
}
