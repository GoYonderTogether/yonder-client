import type { SavedPreviewImage } from "../lib/image-preview-download.ts";

export function downloadKey(id: string) {
	return `yonder:image-preview-download:${id}`;
}

export function readCopy(key: string): SavedPreviewImage | null {
	try {
		return JSON.parse(localStorage.getItem(key) ?? "null");
	} catch {
		return null;
	}
}

export function rememberCopy(key: string, image: SavedPreviewImage | null) {
	try {
		if (image) localStorage.setItem(key, JSON.stringify(image));
		else localStorage.removeItem(key);
		window.dispatchEvent(new Event("yonder:attachment-saved"));
	} catch {
		// Keep the current preview usable when browser storage is unavailable.
	}
}
