import { isTauri } from "./keychain.ts";

export interface SavedPreviewImage {
	name: string;
	inode: string;
}

const plugin = "plugin:yonder-image-preview-download";

export function supportsImagePreviewDownload() {
	return isTauri() && /Macintosh|Mac OS X/i.test(navigator.userAgent) && !/iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export async function savePreviewImage(name: string, blob: Blob): Promise<SavedPreviewImage> {
	const { invoke } = await import("@tauri-apps/api/core");
	const payload = await new Blob([JSON.stringify(name), "\n", blob]).arrayBuffer();
	return invoke(`${plugin}|save`, payload);
}

export async function checkPreviewImage(image: SavedPreviewImage, reveal = false): Promise<boolean> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke(`${plugin}|check`, { image, reveal });
}
