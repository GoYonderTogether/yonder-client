import { isForeground, subscribeForeground } from "./foreground.ts";

type Delay = number | undefined;

/** One timer per mounted producer. Each scan re-reads its own checkpoints and returns the next delay in ms. */
export function scheduleTaskRecovery(
	scan: (signal: AbortSignal) => Delay | PromiseLike<Delay>,
	reconnect: () => void,
	refreshIdle?: () => boolean,
) {
	const controller = new AbortController();
	const { signal } = controller;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let due = 0;
	let running = false;
	let pending = false;
	async function wake() {
		if (signal.aborted) return;
		if (running) {
			pending = true;
			return;
		}
		clearTimeout(timer);
		running = true;
		let delay: Delay;
		try {
			delay = await scan(signal);
		} catch {
			// Only the producer can schedule retries. Wait for another wake after an unexpected failure.
			delay = undefined;
		}
		running = false;
		if (signal.aborted) return;
		if (pending) {
			pending = false;
			return void wake();
		}
		due = delay === undefined ? 0 : Date.now() + delay;
		if (delay !== undefined) timer = setTimeout(wake, delay);
	}

	// A single resume may report visibility, focus, native foreground and connectivity together.
	let queued = false;
	let reconnected = false;
	let offline = !navigator.onLine;
	function resume() {
		if (queued) return;
		queued = true;
		queueMicrotask(() => {
			queued = false;
			if (signal.aborted) return;
			if (reconnected) {
				reconnected = false;
				// Clear earlier network backoff now, never a failure that occurs after this event.
				reconnect();
			} else if (running || (Date.now() < due && !refreshIdle?.())) return;
			void wake();
		});
	}
	const disconnect = () => {
		offline = true;
	};
	const online = () => {
		offline = false;
		reconnected = true;
		resume();
	};
	const foreground = () => {
		if (!isForeground()) return;
		if (offline && navigator.onLine) online();
		else resume();
	};
	const unsubscribe = subscribeForeground(foreground);
	window.addEventListener("pageshow", foreground);
	window.addEventListener("offline", disconnect);
	window.addEventListener("online", online);
	return {
		wake,
		dispose() {
			controller.abort();
			clearTimeout(timer);
			unsubscribe();
			window.removeEventListener("pageshow", foreground);
			window.removeEventListener("offline", disconnect);
			window.removeEventListener("online", online);
		},
	};
}
