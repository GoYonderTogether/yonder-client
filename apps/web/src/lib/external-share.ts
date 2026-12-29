import { isTauri } from "./keychain.ts";
import { currentPlatform } from "./platform.ts";

export type ShareContent = { text: string; url?: string };
export type ShareScene = "session" | "timeline";

export function canShareNatively(): boolean {
	return (
		typeof navigator !== "undefined" &&
		(typeof navigator.share === "function" || (isTauri() && currentPlatform() !== "desktop"))
	);
}

export async function shareNatively(data: ShareData): Promise<void> {
	try {
		if (typeof navigator.share === "function") return await navigator.share(data);
		// The native fallback only hands text to the chooser. Files must keep their own save path.
		if (!canShareNatively() || data.files?.length) throw new Error("Sharing unavailable");
		const text = [data.text || data.title, data.url && !data.text?.includes(data.url) ? data.url : null]
			.filter(Boolean)
			.join("\n");
		const { invoke } = await import("@tauri-apps/api/core");
		await invoke("plugin:yonder-system-share|share_text", { text });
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
