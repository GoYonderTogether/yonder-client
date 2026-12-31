import { webPreviewUrl } from "../lib/document-navigation.ts";
import { type MenuPoint, useLongPress } from "./use-long-press.ts";

export function messageLink(target: Element) {
	const link = target.closest<HTMLAnchorElement>("a[href]:not([download])");
	return link && webPreviewUrl(link.href) ? link : null;
}

const MESSAGE_CARD = "[data-interaction-card]";
const CARD_INNER_CONTROL =
	"a, button, input, textarea, select, label, [role=button], [contenteditable], .message-attachments";

function messageCardTarget(target: Element) {
	const card = target.closest(MESSAGE_CARD);
	if (!card) return false;
	const inner = target.closest(CARD_INNER_CONTROL);
	return !inner || inner === card;
}

export function ignoreMessagePart(target: EventTarget, touch: boolean) {
	if (!(target instanceof Element)) return true;
	if (target.closest("[data-attachment-id]")) return false;
	if (touch && (messageLink(target) || target.closest("[data-message-reference]"))) return false;
	if (messageCardTarget(target)) return false;
	if (target.closest('[data-aui="slider-field"]')) return true;
	if (target.closest("a, button, input, textarea, select, [role=button], [contenteditable], img, .message-attachments"))
		return true;
	return touch && !target.closest(".message-bubble");
}

export function useMessagePress(
	onOpen: ((point: MenuPoint) => void) | undefined,
	onRead?: (bubble: HTMLElement) => void,
) {
	return useLongPress(onOpen, ignoreMessagePart, onRead);
}
