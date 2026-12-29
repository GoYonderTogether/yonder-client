import { isTauri } from "./keychain.ts";

export type ShareContent = { text: string; url?: string };
export type ShareScene = "session" | "timeline";

export function canShareNatively(): boolean {
	return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

export async function shareNatively(data: ShareData): Promise<void> {
	try {
		await navigator.share(data);
	} catch (error) {
		if (error instanceof DOMException && error.name === "AbortError") return;
		throw error;
	}
}

export async function wechatAvailable(): Promise<boolean> {
	if (!isTauri()) return false;
	try {
		const { invoke } = await import("@tauri-apps/api/core");
		return await invoke<boolean>("plugin:yonder-wechat|available");
	} catch {
		// A desktop or older mobile shell can lack the plugin.
		return false;
	}
}

export function fitsWechat({ text, url }: ShareContent) {
	if (!text.trim() || text.includes("\0")) return false;
	const size = new TextEncoder().encode(text).length;
	if (url === undefined) return size < 10240;
	return (
		size <= 512 && url.length <= 1024 && /^https:\/\/yonderbot\.net\/(?:i\/[A-Za-z0-9_-]+|s\/[0-9a-f]{32})$/.test(url)
	);
}

/** A successful handoff opens the composer. The sender still decides whether to publish. */
export async function openWechatShare(scene: ShareScene, content: ShareContent) {
	if (!fitsWechat(content)) throw new Error("Invalid share text");
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("plugin:yonder-wechat|share", { scene, text: content.text, url: content.url ?? null });
}
