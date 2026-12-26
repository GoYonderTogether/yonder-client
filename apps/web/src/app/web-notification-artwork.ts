import { classicBotPortrait as bot, botAvatarLook } from "../features/shared/bot-avatar-art.ts";
import type { previewFor } from "./notification-preview.tsx";

const logo = "/icon-192.png";

export function webNotificationArtwork(preview: ReturnType<typeof previewFor>) {
	const icon =
		preview.kind === "bot" && (!preview.avatarUrl || botAvatarLook(preview.avatarUrl)) ? bot : preview.avatarUrl;
	return icon && preview.kind !== "system" ? { icon, badge: logo } : { icon: logo };
}

// Share only this build's public Bot portrait URL with the classic worker. Never cache profile URLs or messages.
let published = false;
export async function shareNotificationArtwork() {
	if (published || typeof caches === "undefined") return;
	const cache = await caches.open("yonder-notification-artwork");
	await cache.put("/notification-artwork", Response.json({ bot }));
	published = true;
}
