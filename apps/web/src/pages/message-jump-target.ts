import { flushSync } from "react-dom";
import "./message-jump-target.css";

// DOM order puts the body before its attachments and a card before its nested controls.
// Never scroll to a replay shortcut, quoted excerpt, or the whole sender run.
export function messageJumpTarget(entry: HTMLElement): HTMLElement {
	return (
		entry.querySelector<HTMLElement>(
			".message-bubble, [data-interaction-card], .message-attachment-open, .system-notice-text",
		) ??
		entry.querySelector<HTMLElement>(":scope > :first-child") ??
		entry
	);
}

// A selected excerpt is rendered text, not Markdown or the server's truncated preview.
export function revealMessageExcerpt(target: HTMLElement, excerpt?: string): Range | undefined {
	if (!excerpt?.trim() || !target.matches(".message-bubble")) return;
	const content = target.querySelector(".message-content");
	if (!content) return;
	const text = content.textContent;
	const start = text.indexOf(excerpt);
	if (start < 0 || start !== text.lastIndexOf(excerpt)) return;

	const end = start + excerpt.length;
	const range = document.createRange();
	const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
	let offset = 0;
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const next = offset + (node.nodeValue?.length ?? 0);
		if (offset <= start && start < next) range.setStart(node, start - offset);
		if (end <= next) {
			range.setEnd(node, end - offset);
			// textContent joins unrelated paragraphs or table cells with no separator.
			if (
				range.startContainer !== node &&
				range.cloneContents().querySelector(".message-content-block, p, li, td, th, br")
			)
				return;
			const expand = target.querySelector<HTMLButtonElement>(
				'[data-long-message-control] button[aria-expanded="false"]',
			);
			if (expand) {
				// A jump only reveals this excerpt. Keep the reader's saved choice.
				expand.dataset.revealExcerpt = "";
				flushSync(() => expand.click());
				delete expand.dataset.revealExcerpt;
			}
			return range;
		}
		offset = next;
	}
}

export function highlightMessageExcerpt(range: Range | undefined) {
	if (!range || !globalThis.Highlight || !globalThis.CSS?.highlights) return;
	const name = "message-jump-excerpt";
	const highlight = CSS.highlights.get(name) ?? new Highlight();
	highlight.add(range);
	CSS.highlights.set(name, highlight);
	return () => {
		highlight.delete(range);
		if (!highlight.size && CSS.highlights.get(name) === highlight) CSS.highlights.delete(name);
	};
}
