import { emptyRowReason, isReadableMessage, type RowRendering } from "@yonder/chat-model";
import type { Message } from "@yonder/protocol";

export const STICK_DISTANCE = 48;
/** How far the reader has to leave the end before 「回到最新」 appears. */
export const LATEST_DISTANCE = 120;

export type ScrollMetrics = { scrollHeight: number; clientHeight: number; scrollTop: number };
type ScrollItem = { id: string; senderId?: string | undefined };

export function distanceToEnd({ scrollHeight, clientHeight, scrollTop }: ScrollMetrics) {
	return scrollHeight - clientHeight - scrollTop;
}

/**
 * The end counts as reached within about one line of it. Images that load late, fractional layout
 * and the overscroll of a phone move the end by a few pixels without the reader leaving it.
 */
export function isAtEnd(metrics: ScrollMetrics, tolerance = STICK_DISTANCE) {
	// scrollTop can be fractional while the scroll dimensions are rounded.
	return metrics.clientHeight > 0 && distanceToEnd(metrics) <= tolerance;
}

export function isLatestAway(metrics: ScrollMetrics) {
	return distanceToEnd(metrics) > LATEST_DISTANCE;
}

/** An optimistic message is the id `useSendMessage` gives a send from this tab before the server answers. */
const OPTIMISTIC_PREFIX = "temp_";

/**
 * A message is the reader's own when this tab sent it: an optimistic one always is, and a saved one
 * when its sender is the signed-in person. The id alone is enough before `/v1/me` has answered.
 * Replacing the optimistic copy with the server's is the same send again, so `previousLast` vetoes it.
 */
export function isOwnMessage(item: ScrollItem | undefined, selfId: string | undefined, previousLast?: string) {
	if (!item) return false;
	const replaced = Boolean(previousLast?.startsWith(OPTIMISTIC_PREFIX)) && !item.id.startsWith(OPTIMISTIC_PREFIX);
	return !replaced && (item.id.startsWith(OPTIMISTIC_PREFIX) || Boolean(selfId && item.senderId === selfId));
}

/** A stream may finish after a newer row. Keep arrival order on screen, even across a history prepend. */
export function messageArrivals(
	previous: readonly Message[],
	items: readonly Message[],
	unseen: ReadonlySet<string>,
	selfId: string | undefined,
	support?: RowRendering,
) {
	const before = new Map(previous.map((message) => [message.id, message]));
	const last = previous.at(-1)?.id;
	const boundary = items.findLastIndex((message) => before.has(message.id));
	const pending = new Set<string>();
	let own = false;
	let incoming = false;
	for (const [index, message] of items.entries()) {
		const old = before.get(message.id);
		if (!old) {
			// A replacement page without an overlapping row is a fresh baseline.
			if (index <= boundary || (boundary < 0 && !last?.startsWith(OPTIMISTIC_PREFIX))) continue;
			if (isOwnMessage(message, selfId)) {
				own ||= isOwnMessage(message, selfId, last);
				continue;
			}
		} else if (!unseen.has(message.id) && (old === message || !selfId || isReadableMessage(old, selfId, support))) {
			continue;
		}
		incoming ||= (!old || Boolean(emptyRowReason(old, support))) && !emptyRowReason(message, support);
		if (selfId && isReadableMessage(message, selfId, support)) pending.add(message.id);
	}
	return { own, incoming, pending };
}
