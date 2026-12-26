import { sourceTarget } from "./source-target.ts";

export function preventUnhandledDropNavigation() {
	function onDrop(event: DragEvent) {
		const transfer = event.dataTransfer;
		if (event.defaultPrevented || !transfer) return;
		const input = Array.from(transfer.types).includes("Files")
			? "input[type=file]:enabled"
			: "textarea, input, [contenteditable=true], [contenteditable=plaintext-only]";
		if (event.target instanceof Element && event.target.closest(input)) return;
		event.preventDefault();
		if (event.type === "dragover") transfer.dropEffect = "none";
	}

	// Let the composer and other drop targets handle the event first.
	window.addEventListener("dragover", onDrop);
	window.addEventListener("drop", onDrop);
	return () => {
		window.removeEventListener("dragover", onDrop);
		window.removeEventListener("drop", onDrop);
	};
}

export function webPreviewUrl(value: string, current = window.location): URL | undefined {
	let url: URL;
	try {
		url = new URL(value, current.href);
	} catch {
		return;
	}
	if (
		(url.protocol === "https:" || url.protocol === "http:") &&
		(url.protocol !== current.protocol || url.host !== current.host) &&
		!url.username &&
		!url.password
	)
		return url;
}

export function interceptExternalLinks(open: (url: string, link: HTMLAnchorElement) => void, native = false) {
	function onClick(event: MouseEvent) {
		if (
			event.defaultPrevented ||
			(event.type === "click" ? event.button !== 0 : event.button !== 1) ||
			!(event.target instanceof Element)
		)
			return;
		const link = event.target.closest<HTMLAnchorElement>("a[href]");
		if (!link || link.hasAttribute("download")) return;
		if (link.protocol === "codex:") {
			const href = link.getAttribute("href") ?? "";
			const allowed = link.dataset.sourceTag === "codex" && sourceTarget(href)?.origin === "codex";
			if (!allowed || native) event.preventDefault();
			if (allowed && native) open(href, link);
			return;
		}
		const url = webPreviewUrl(link.href);
		if (url) {
			event.preventDefault();
			open(url.href, link);
		} else if (link.username || link.password || /^(?:blob|data|file|javascript):/i.test(link.href)) {
			event.preventDefault();
		}
	}
	document.addEventListener("click", onClick);
	document.addEventListener("auxclick", onClick);
	return () => {
		document.removeEventListener("click", onClick);
		document.removeEventListener("auxclick", onClick);
	};
}
