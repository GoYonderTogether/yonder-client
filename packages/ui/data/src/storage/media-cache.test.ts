import { expect, test, vi } from "vitest";
import { clearChatCache } from "./chat-cache.ts";
import { discardMedia, loadMedia, onMediaInvalidated } from "./media-cache.ts";

const openChatCache = vi.hoisted(() => vi.fn<() => Promise<IDBDatabase>>());
vi.mock("./chat-cache.ts", async (original) => ({
	...(await original<typeof import("./chat-cache.ts")>()),
	openChatCache,
	readChatCache: async () => undefined,
}));

// Keep the record store across independent reads, with the index and blob in one transaction.
function recordsCache() {
	const records = new Map<string, unknown>();
	openChatCache.mockResolvedValue({
		transaction() {
			const requests: Array<{ onsuccess: (() => void) | undefined }> = [];
			const store = {
				get(key: string) {
					const request = {
						get result() {
							return records.get(key);
						},
						onsuccess: undefined,
					};
					requests.push(request);
					return request;
				},
				put: (value: unknown, key: string) => records.set(key, value),
				delete: (key: string) => records.delete(key),
			};
			const tx = { objectStore: () => store, oncomplete: undefined as (() => void) | undefined };
			queueMicrotask(() => {
				for (const request of requests) request.onsuccess?.();
				tx.oncomplete?.();
			});
			return tx;
		},
	} as unknown as IDBDatabase);
	return records;
}

function attachmentDownload() {
	const blob = new Blob(["full"], { type: "image/png" });
	return {
		kind: "image" as const,
		localIsOriginal: true,
		sign: vi.fn(async (): Promise<{ url: string | null }> => ({ url: null })),
		local: vi.fn(async () => blob),
	};
}

function delayedAttachment() {
	const download = attachmentDownload();
	let resolve!: (blob: Blob) => void;
	const pending = new Promise<Blob>((done) => {
		resolve = done;
	});
	download.local.mockReturnValueOnce(pending);
	return { download, resolve };
}

test("an attachment thumbnail served by the full content endpoint persists once for both views", async () => {
	const records = recordsCache();
	const photo = { attachmentId: "local-photo" };
	const download = attachmentDownload();
	await loadMedia("alice", photo, "thumb", download);
	vi.resetModules();
	const restarted = await import("./media-cache.ts");
	for (const variant of ["thumb", "original"] as const) {
		const result = await restarted.loadMedia("alice", photo, variant, download);
		expect(await result?.blob.text()).toBe("full");
	}
	expect(download.sign).toHaveBeenCalledOnce();
	expect(download.local).toHaveBeenCalledOnce();
	expect([...records.values()].filter((item) => item instanceof Blob)).toHaveLength(1);
	expect(await restarted.loadMedia("bob", photo, "original")).toBeUndefined();
	expect(await restarted.loadMedia("alice", photo, "original", undefined, false)).toBeUndefined();
	restarted.discardMedia("alice", [photo]);
	expect(await restarted.loadMedia("alice", photo, "original")).toBeUndefined();
	expect(await restarted.loadMedia("alice", photo, "thumb")).toBeUndefined();
});

test("signed thumbnails and unconfirmed local variants never stand in for originals", async () => {
	recordsCache();
	const photo = { attachmentId: "signed" };
	const download = attachmentDownload();
	download.sign.mockResolvedValueOnce({ url: "https://images.invalid/thumbnail" });
	const thumb = new Blob(["tiny"], { type: "image/png" });
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(thumb)),
	);
	try {
		expect(await (await loadMedia("alice", photo, "thumb", download))?.blob.text()).toBe("tiny");
		expect(await loadMedia("alice", photo, "original")).toBeUndefined();
		expect(await (await loadMedia("alice", photo, "original", download))?.blob.text()).toBe("full");
		expect(download.local).toHaveBeenCalledOnce();
	} finally {
		vi.unstubAllGlobals();
	}
	for (const resource of [{ attachmentId: "other" }, { meetingId: "meeting", photoId: "photo" }]) {
		await loadMedia("alice", resource, "thumb", { ...download, localIsOriginal: false });
		expect(await loadMedia("alice", resource, "original")).toBeUndefined();
	}
});

test("an original opened while its local thumbnail is loading shares that download", async () => {
	recordsCache();
	const photo = { attachmentId: "opening" };
	const { download, resolve } = delayedAttachment();
	const thumb = loadMedia("alice", photo, "thumb", download);
	await vi.waitFor(() => expect(download.local).toHaveBeenCalledOnce());
	const original = loadMedia("alice", photo, "original", download);
	resolve(new Blob(["original"], { type: "image/png" }));
	const [a, b] = await Promise.all([thumb, original]);
	expect(await a?.blob.text()).toBe("original");
	expect(await b?.blob.text()).toBe("original");
	expect(download.local).toHaveBeenCalledOnce();
	expect(download.sign).toHaveBeenCalledOnce();
});

test.each(["recall", "logout"])("a pending local fallback cannot repopulate either view after %s", async (action) => {
	recordsCache();
	const photo = { attachmentId: "revoked" };
	const { download, resolve } = delayedAttachment();
	const thumb = loadMedia("alice", photo, "thumb", download);
	await vi.waitFor(() => expect(download.local).toHaveBeenCalledOnce());
	const original = loadMedia("alice", photo, "original", download);
	if (action === "recall") discardMedia("alice", [photo]);
	else await clearChatCache();
	resolve(new Blob(["gone"], { type: "image/png" }));
	expect(await Promise.all([thumb, original])).toEqual([undefined, undefined]);
	expect(await loadMedia("alice", photo, "original")).toBeUndefined();
	expect(await loadMedia("alice", photo, "thumb")).toBeUndefined();
});

test("secret, oversized and invalid fallbacks cannot seed either cache key", async () => {
	const records = recordsCache();
	const photo = { attachmentId: "private" };
	const download = attachmentDownload();
	expect(await (await loadMedia("alice", photo, "thumb", download, false))?.blob.text()).toBe("full");
	expect(records.size).toBe(0);
	const large = new Blob(["sample"], { type: "image/png" });
	vi.spyOn(large, "size", "get").mockReturnValue(200 * 1024 * 1024 + 1);
	download.local.mockResolvedValueOnce(large).mockResolvedValueOnce(new Blob(["invalid"], { type: "text/plain" }));
	expect((await loadMedia("alice", photo, "thumb", download))?.blob).toBe(large);
	await expect(loadMedia("alice", photo, "thumb", download)).rejects.toThrow("invalid_media_content");
	expect(await loadMedia("alice", photo, "original")).toBeUndefined();
	expect(await loadMedia("alice", photo, "thumb")).toBeUndefined();
});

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

test("signed attachment progress counts received bytes without changing the payload or MIME type", async () => {
	recordsCache();
	const onProgress = vi.fn();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new Uint8Array([1, 2]));
			controller.enqueue(new Uint8Array([3, 4, 5]));
			controller.close();
		},
	});
	const fetch = vi
		.spyOn(globalThis, "fetch")
		.mockResolvedValue(new Response(stream, { headers: { "content-type": "application/zip" } }));
	try {
		const result = await loadMedia("owner", { attachmentId: "progress" }, "original", {
			sign: async () => ({ url: "https://media.test/a.zip" }),
			local: vi.fn(),
			onProgress,
		});
		expect(onProgress.mock.calls).toEqual([[2], [5]]);
		expect(result?.blob.type).toBe("application/zip");
		if (!result) throw new Error("Missing download");
		expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
	} finally {
		fetch.mockRestore();
	}
});
