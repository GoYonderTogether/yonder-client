import { TASK_ICONS } from "@yonder/protocol";
import bot from "../features/shared/bot-portraits/classic.9cc9461519bfa928.png?url&no-inline";
import { taskIconUrl } from "../pages/task-icon.tsx";
import type { previewFor } from "./notification-preview.tsx";

const logo = "/icon-192.png";

export function webNotificationArtwork(preview: ReturnType<typeof previewFor>) {
	const icon = preview.icon
		? taskIconUrl(preview.icon)
		: (preview.avatarUrl ?? (preview.kind === "bot" ? bot : undefined));
	return icon && preview.kind !== "system" ? { icon, badge: logo } : { icon: logo };
}

// Share only this build's public asset names with the classic worker. Never cache profile URLs or messages.
let published = false;
export async function shareNotificationArtwork() {
	if (published || typeof caches === "undefined") return;
	const assets = Object.fromEntries(TASK_ICONS.map(({ id }) => [id, taskIconUrl(id)]));
	const cache = await caches.open("yonder-notification-artwork");
	await cache.put("/notification-artwork", Response.json({ bot, tasks: assets }));
	published = true;
}
