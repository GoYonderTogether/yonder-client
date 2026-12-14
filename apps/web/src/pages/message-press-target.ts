import { webPreviewUrl } from "../lib/document-navigation.ts";

export function messageLink(target: Element) {
	const link = target.closest<HTMLAnchorElement>("a[href]:not([download])");
	return link && webPreviewUrl(link.href) ? link : null;
}

export function ignoreMessagePart(target: EventTarget, touch: boolean) {
	if (!(target instanceof Element)) return true;
	if (target.closest("[data-attachment-id]")) return false;
	if (touch && (messageLink(target) || target.closest("[data-message-reference]"))) return false;
	if (target.closest("a, button, input, textarea, select, [role=button], [contenteditable], img, .message-attachments"))
		return true;
	return touch && !target.closest(".message-bubble");
}
