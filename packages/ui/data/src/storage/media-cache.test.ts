import { expect, test, vi } from "vitest";
import { clearChatCache } from "./chat-cache.ts";
import { discardMedia, loadMedia, onMediaInvalidated } from "./media-cache.ts";

const openChatCache = vi.hoisted(() => vi.fn<() => Promise<IDBDatabase>>());
vi.mock("./chat-cache.ts", async (original) => ({
	...(await original<typeof import("./chat-cache.ts")>()),
	openChatCache,
}));

test("an outgoing attachment stays local during cache writes and respects cache boundaries", async () => {
	const photo = { attachmentId: "sent-photo" };
	const blob = new Blob(["photo"], { type: "image/png" });
	const download = { sign: vi.fn(async () => ({ url: null })), local: vi.fn(async () => blob) };
	const unavailable = new Error("local_storage_unavailable");
	openChatCache.mockRejectedValue(unavailable);
	function startCaching() {
		let finish!: () => void;
		const pending = new Promise<IDBDatabase>((_, reject) => {
			finish = () => reject(unavailable);
		});
		openChatCache.mockReturnValueOnce(pending);
		return { saving: loadMedia("alice", photo, "original", { ...download, localBlob: blob }), finish };
	}

	const outgoing = startCaching();
	for (const variant of ["thumb", "original"] as const) {
		await expect(loadMedia("alice", photo, variant)).resolves.toEqual({ blob });
		await expect(loadMedia("alice", photo, variant, download)).resolves.toEqual({ blob });
	}
	expect(download.sign).not.toHaveBeenCalled();
	expect(download.local).not.toHaveBeenCalled();
	await expect(loadMedia("bob", photo, "thumb")).resolves.toBeUndefined();
	await expect(loadMedia("alice", { attachmentId: "another-photo" }, "thumb")).resolves.toBeUndefined();
	await expect(loadMedia("alice", photo, "thumb", undefined, false)).resolves.toBeUndefined();

	const invalidated = vi.fn();
	const stop = onMediaInvalidated("alice", photo, "thumb", invalidated);
	discardMedia("alice", [photo]);
	stop();
	expect(invalidated).toHaveBeenCalledOnce();
	await expect(loadMedia("alice", photo, "thumb")).resolves.toBeUndefined();
	outgoing.finish();
	await expect(outgoing.saving).resolves.toBeUndefined();

	const oldSession = startCaching();
	await clearChatCache();
	await expect(loadMedia("alice", photo, "original")).resolves.toBeUndefined();
	oldSession.finish();
	await expect(oldSession.saving).resolves.toBeUndefined();
});
