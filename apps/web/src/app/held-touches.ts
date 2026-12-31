// Touch identifiers are independent of PointerEvent.pointerId. The first touchstart
// following the owner's pointerdown identifies the contact to watch for a missing up.
export function trackHeldTouches(signal: AbortSignal, interrupt: () => void) {
	let owner: number | undefined;
	let other: { start: Touch; at: number; lastY: number; scroller: HTMLElement; moved: boolean } | undefined;
	const options = { capture: true, signal, passive: false };

	function start(event: TouchEvent) {
		const touch = event.changedTouches?.[0];
		if (!touch) return;
		if (owner === undefined) {
			owner = touch.identifier;
			return;
		}
		if (other || !(touch.target instanceof Element) || !event.cancelable) return;
		// Browsers suppress native scroll and compatibility clicks for a second contact
		// while the first is held on a touch-action:none surface. Handle only this contact.
		const scroller = touch.target.closest<HTMLElement>(
			"[data-conversation-scroll], [data-frame-scroll], [data-overlay-body]",
		);
		if (!scroller) return;
		event.preventDefault();
		other = { start: touch, at: event.timeStamp, lastY: touch.clientY, scroller, moved: false };
	}

	function move(event: TouchEvent) {
		if (!other) return;
		const { start, scroller, lastY } = other;
		const touch = Array.from(event.changedTouches).find((t) => t.identifier === start.identifier);
		if (!touch) return;
		if (!other.moved && Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) < 8) return;
		other.moved = true;
		scroller.scrollTop += lastY - touch.clientY;
		other.lastY = touch.clientY;
	}

	function end(event: TouchEvent) {
		// A missing pointerup is an interruption, never consent to send.
		if (!event.touches?.length || !Array.from(event.touches).some((touch) => touch.identifier === owner)) {
			if (event.type === "touchcancel") interrupt();
			else setTimeout(interrupt, 0);
			return;
		}
		if (!other) return;
		const { start, moved, at } = other;
		const touch = Array.from(event.changedTouches).find((t) => t.identifier === start.identifier);
		if (!touch) return;
		other = undefined;
		if (
			!event.isTrusted ||
			event.type !== "touchend" ||
			event.timeStamp - at > 500 ||
			moved ||
			!(start.target instanceof Element)
		)
			return;
		if (Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY) >= 8) return;
		// Limit click emulation to reading and navigation. Never synthesize a send, approval or form submission.
		const control = start.target.closest<HTMLButtonElement>(
			"button:is([data-message-quote], [data-chat-jump-latest], [data-chat-jump-unread], [data-chat-jump-back], [aria-expanded], [aria-haspopup], .message-sources-trigger)",
		);
		if (control?.contains(document.elementFromPoint(touch.clientX, touch.clientY))) control.click();
	}

	window.addEventListener("touchstart", start, options);
	window.addEventListener("touchmove", move, options);
	window.addEventListener("touchcancel", end, options);
	window.addEventListener("touchend", end, options);
}
