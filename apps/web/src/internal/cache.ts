import { CACHE_STORAGE_KEY, clearInvite, createDefaultStorage } from "@yonder/ui-data";
import { WEB_SESSION_EXPIRY } from "@yonder/ui-data/web-session";

// Only these stores belong to the isolated Web app. Never clear an entire origin,
// delete another application's database, or touch a native credential store.
const prefixes = [
	"yonder:device-onboarding-done:",
	"yonder:image-preview-download:",
	"yonder.detail-tabs.v1.",
	"yonder.me-section.",
	"yonder.notification-preview-offered:",
	"yonder.meeting-preview.",
	"yonder.meeting-upload.",
	"yonder.meeting-backup.",
	"yonder.meeting-live-submitted.",
];

// Clear in place. Deleting a database would block on open tabs and active connections.
function emptyStores(name: string, stores: string[]) {
	return new Promise<void>((resolve, reject) => {
		const request = indexedDB.open(name);
		request.onupgradeneeded = () => {
			// The database did not exist. Avoid creating an empty schema at version 1.
			request.transaction?.abort();
			resolve();
		};
		request.onerror = () => reject(request.error);
		request.onsuccess = () => {
			const db = request.result;
			try {
				const transaction = db.transaction(stores, "readwrite");
				transaction.oncomplete = () => resolve();
				transaction.onabort = () => reject(transaction.error);
				for (const store of stores) transaction.objectStore(store).clear();
			} catch (error) {
				reject(error);
			} finally {
				db.close();
			}
		};
	});
}

export async function clearTestCache() {
	const storage = createDefaultStorage();
	storage.remove(CACHE_STORAGE_KEY);
	storage.remove(WEB_SESSION_EXPIRY);
	clearInvite(storage);
	for (let index = localStorage.length - 1; index >= 0; index--) {
		const key = localStorage.key(index);
		if (key && prefixes.some((prefix) => key.startsWith(prefix))) localStorage.removeItem(key);
	}
	if (!globalThis.indexedDB) return;
	await Promise.all([
		emptyStores("yonder-chat", ["records"]),
		emptyStores("yonder-meeting-recorder", ["records", "audio"]),
		emptyStores("yonder-meeting-photos", ["photos"]),
	]);
}
