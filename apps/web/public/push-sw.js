// The installed web app and Web Push share this root registration so existing subscriptions survive.
//
// The server encrypts the whole notification, so this worker never decides what may be shown: it
// displays the title and body it was given and opens the conversation the payload names.
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Yonder</title>
<style>
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font-family: system-ui, sans-serif; }
main { padding: 1rem; text-align: center; }
button { font: inherit; padding: .5em 1em; }
</style>
<main>
  <h1>You’re offline</h1>
  <button type="button">Try again</button>
</main>
<script>
const retry = document.querySelector('button');
retry.addEventListener('click', () => location.reload());
let locale;
try { locale = localStorage.getItem('yonder.locale'); } catch {}
if (locale === 'zh-CN' || (locale !== 'en' && /^zh\\b/i.test(navigator.language))) {
  document.documentElement.lang = 'zh-CN';
  document.querySelector('h1').textContent = '网络连接已断开';
  retry.textContent = '重试';
}
</script>
</html>`;

self.addEventListener("install", () => {
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
	const { request } = event;
	if (request.method !== "GET" || request.mode !== "navigate") return;
	const { origin, pathname } = new URL(request.url);
	if (origin !== self.location.origin || /^\/(?:api|assets|files|v1)(?:\/|$)/.test(pathname)) return;
	if (/^\/[\w-]+\.(?:ico|js|json|png|svg|webmanifest)$/.test(pathname)) return;
	// Navigation follows the deployed HTML. The ordinary HTTP cache handles hashed assets.
	event.respondWith(
		fetch(request).catch(
			() =>
				new Response(OFFLINE_PAGE, {
					status: 503,
					headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
				}),
		),
	);
});

const AVATAR_ORIGINS = new Set([
	"https://yonderbot.net",
	"https://preview.yonderbot.net",
	"https://yonder.zethai.cn",
	"https://cdn.yonder.zethai.cn",
]);

function safeAvatarUrl(raw) {
	if (typeof raw !== "string" || !raw) return undefined;
	try {
		const url = new URL(raw, self.location.origin);
		if (url.origin === self.location.origin) return url.href;
		if (url.protocol === "https:" && AVATAR_ORIGINS.has(url.origin) && url.pathname.startsWith("/files/avatars/"))
			return url.href;
	} catch {
		return undefined;
	}
	return undefined;
}

// Prefer validated sender avatars; otherwise fall back to local build-hashed Bot artwork or the app icon.
async function artwork(payload) {
	const logo = "/icon-192.png";
	const avatar = safeAvatarUrl(payload.senderAvatarUrl);
	if (avatar) return { icon: avatar, badge: logo };
	if (payload.senderKind !== "bot") return { icon: logo };
	try {
		const cache = await caches.open("yonder-notification-artwork");
		const assets = await (await cache.match("/notification-artwork"))?.json();
		const icon = assets?.bot;
		if (typeof icon === "string" && new URL(icon, self.location.origin).origin === self.location.origin)
			return { icon, badge: logo };
	} catch {
		// Storage-restricted browsers can still show the standard app icon.
	}
	return { icon: logo };
}

self.addEventListener("push", (event) => {
	if (!event.data) return;
	let payload;
	try {
		payload = event.data.json();
	} catch {
		return;
	}
	if (!payload || typeof payload !== "object") return;
	const socketRecipient = typeof payload.recipientMemberId === "string" ? payload.recipientMemberId : undefined;
	const title = typeof payload.title === "string" && payload.title ? payload.title : "Yonder";
	const body = typeof payload.body === "string" ? payload.body : "";
	const conversationId = typeof payload.conversationId === "string" ? payload.conversationId : "";
	const itemId = typeof payload.itemId === "string" ? payload.itemId : undefined;
	event.waitUntil(
		artwork(payload).then((image) =>
			self.registration.showNotification(title, {
				body,
				tag: typeof payload.notificationId === "string" ? payload.notificationId : undefined,
				data: { conversationId, itemId, socketRecipient, messageId: payload.messageId },
				...image,
			}),
		),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const conversationId = event.notification.data?.conversationId;
	const itemId = event.notification.data?.itemId;
	const recipientMemberId = event.notification.data?.socketRecipient;
	const messageId = event.notification.data?.messageId;
	const path = itemId
		? `/tasks/${encodeURIComponent(itemId)}`
		: conversationId
			? `/messages/${encodeURIComponent(conversationId)}`
			: "/messages";
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
			for (const client of windows) {
				// A window already showing Yonder is focused and told where to go.
				if (new URL(client.url).origin === self.location.origin) {
					await client.focus();
					client.postMessage({ type: "notification.open", conversationId, itemId, recipientMemberId, messageId });
					return;
				}
			}
			// A new tab has no listener yet. Keep the target out of the HTTP request.
			if (recipientMemberId && messageId && conversationId) {
				const target = new URLSearchParams({ recipientMemberId, conversationId, messageId });
				if (itemId) target.set("itemId", itemId);
				await self.clients.openWindow(`/ai#notification?${target}`);
			} else await self.clients.openWindow(path);
		})(),
	);
});
