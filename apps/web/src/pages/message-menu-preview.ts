/**
 * The original stays in the scrolling log so lifting it never shifts nearby messages. Only
 * the pressed surface is duplicated, never the article, its controls or neighbouring cards.
 */
export function liftMessage(source: HTMLElement, panel: HTMLElement) {
	// A detached DOM copy would outlive a recording's live access checks.
	if (source.querySelector("[data-recording-quote]")) return;
	const preview = source.cloneNode(true) as HTMLElement;
	preview.querySelector("[data-message-quick-actions]")?.remove();
	for (const node of [preview, ...preview.querySelectorAll("[id], [data-attachment-id]")]) {
		node.removeAttribute("id");
		node.removeAttribute("data-attachment-id");
	}
	preview.inert = true;
	preview.setAttribute("aria-hidden", "true");
	preview.classList.add("message-menu-preview");
	if (source.closest("[data-main-bot-home]")) preview.setAttribute("data-main-bot-home", "");
	preview.style.width = `${source.offsetWidth}px`;
	const style = getComputedStyle(source);
	preview.style.fontSize = style.fontSize;
	preview.style.borderRadius = style.borderRadius;
	// The portal is outside the chat run. Keep its line box, padding and fractional wrapping width.
	if (source.classList.contains("message-bubble")) {
		// Long press animates the source scale. Undo it and round away transform noise
		// at layout precision so a fractional pixel cannot wrap the last character.
		const scale = Number.parseFloat(style.scale) || 1;
		const width = source.getBoundingClientRect().width;
		preview.style.width = `${scale === 1 ? width : Math.round((width / scale) * 64) / 64}px`;
		preview.style.padding = style.padding;
		preview.style.lineHeight = style.lineHeight;
		preview.style.minHeight = style.minHeight;
	}
	panel.before(preview);
	const tables = source.querySelectorAll<HTMLTableElement>("table[data-previous]");
	preview.querySelectorAll<HTMLTableElement>("table[data-previous]").forEach((table, index) => {
		table.scrollLeft = tables[index]?.scrollLeft ?? 0;
	});
	source.setAttribute("data-message-lifted", "");
	return {
		position(left: number, top: number, width: number, height: number, finger: number, self: boolean) {
			const gap = 12;
			const panelHeight = panel.offsetHeight;
			const room = Math.max(1, height - panelHeight - gap);
			const scale = Math.min(1.03, width / preview.offsetWidth, room / preview.offsetHeight);
			const w = preview.offsetWidth * scale;
			const h = preview.offsetHeight * scale;
			const rect = source.getBoundingClientRect();
			const bottom = top + height;
			const x = Math.max(left, Math.min(self ? rect.right - w : rect.left, left + width - w));
			// Prefer the original location, with the menu on the side furthest from the finger.
			const above = finger > top + height / 2;
			const minY = top + (above ? panelHeight + gap : 0);
			const maxY = bottom - h - (above ? 0 : panelHeight + gap);
			const y = Math.max(minY, Math.min(rect.top, maxY));
			preview.style.left = `${x}px`;
			preview.style.top = `${y}px`;
			preview.style.transform = `scale(${scale})`;
			panel.style.top = `${above ? y - panelHeight - gap : y + h + gap}px`;
			const menuX = self ? x + w - panel.offsetWidth : x;
			panel.style.left = `${Math.max(left, Math.min(menuX, left + width - panel.offsetWidth))}px`;
		},
		dispose() {
			source.removeAttribute("data-message-lifted");
			preview.remove();
		},
	};
}
