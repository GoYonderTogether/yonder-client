// @vitest-environment jsdom
// Send failures, and cancelling an upload in flight; the shared mocks mirror use-chat-draft.test.tsx.
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { useChatDraft } from "./use-chat-draft.ts";

const local = vi.hoisted(() => ({
	values: new Map<string, unknown>(),
	generation: 0,
	upload: vi.fn(),
	transcribe: vi.fn(),
	prepare: vi.fn(),
	failWrite: vi.fn((_key: string) => false),
	waitWrite: vi.fn<() => Promise<void> | undefined>(),
}));
vi.mock("../lib/prepare-image.ts", () => ({
	isImageFile: (_name: string, mime: string) => mime.startsWith("image/"),
	prepareImage: local.prepare,
}));
vi.mock("@yonder/ui-data", async () => ({
	// The real error class, so a refusal the hook recognises is the same one the API client throws.
	ApiError: (await import("@yonder/api-client")).ApiError,
	useDataQueryClient: () => ({ invalidateQueries: vi.fn() }),
	useApi: () => ({ uploadAttachment: local.upload, transcribeAudio: local.transcribe }),
	attachmentCacheKey: (owner: string, id: string) => `blob:${owner}:${id}`,
	chatCacheGeneration: () => local.generation,
	readChatCache: async (key: string) => local.values.get(key),
	writeChatCache: async (key: string, value: unknown, generation = local.generation) => {
		if (local.failWrite(key)) throw new Error("quota_exceeded");
		const pending = local.waitWrite();
		if (pending) await pending;
		if (generation === local.generation) local.values.set(key, value);
	},
	updateChatCache: async (key: string, update: (value: unknown) => unknown, generation: number) => {
		if (generation === local.generation) local.values.set(key, update(local.values.get(key)));
	},
	removeChatCache: async (key: string) => {
		local.values.delete(key);
	},
}));
beforeEach(() => {
	local.values.clear();
	local.generation = 0;
	local.failWrite.mockReset().mockReturnValue(false);
	local.waitWrite.mockReset();
	local.prepare.mockReset().mockResolvedValue(undefined);
	local.transcribe.mockReset();
	local.upload
		.mockReset()
		.mockResolvedValue({ id: "att_uploaded", kind: "file", name: "notes.txt", mimeType: "text/plain", size: 4 });
});

test.each(["storage_limit", "attachment_storage_limit"])(
	"a %s refusal keeps the attachment and identifies storage",
	async (reason) => {
		const { ApiError } = await import("@yonder/api-client");
		const result = renderHook(() => useChatDraft("alice", "attachment-quota"));
		await waitFor(() => expect(result.result.current.loaded).toBe(true));
		act(() => result.result.current.addFiles([new File(["notes"], "report.txt", { type: "text/plain" })]));
		local.upload.mockRejectedValueOnce(
			new ApiError({
				code: "upload_invalid",
				status: 413,
				message: "upload_invalid",
				details: { reason },
			}),
		);
		await act(() => result.result.current.submit(vi.fn()));
		expect(result.result.current.error).toBe("chat.storageFull");
		expect(result.result.current.files).toHaveLength(1);
	},
);

test("a refused send keeps the draft and shows the server's own reason instead of the generic line", async () => {
	const { ApiError } = await import("@yonder/api-client");
	const cases = [
		["visit_limit", "errors.visit_limit"],
		["visit_denied", "errors.visit_denied"],
		["visit_cap", "errors.visit_cap"],
	] as const;
	for (const [code, key] of cases) {
		local.values.clear();
		const result = renderHook(() => useChatDraft("alice", `refused-${code}`));
		await waitFor(() => expect(result.result.current.loaded).toBe(true));
		act(() => result.result.current.setText(`blocked by ${code}`));
		const send = vi.fn().mockRejectedValue(new ApiError({ code, status: 409, message: code }));
		await act(() => result.result.current.submit(send));
		expect(result.result.current.error).toBe(key);
		expect(result.result.current.text).toBe(`blocked by ${code}`);
		result.unmount();
	}
});

test("an ordinary failure and a plain network error keep the generic preserved-draft line", async () => {
	const result = renderHook(() => useChatDraft("alice", "generic"));
	await waitFor(() => expect(result.result.current.loaded).toBe(true));
	act(() => result.result.current.setText("still here"));
	await act(() => result.result.current.submit(vi.fn().mockRejectedValue(new Error("network"))));
	expect(result.result.current.error).toBe("chat.sendPreserved");
	expect(result.result.current.text).toBe("still here");
});

test("cancelling an in-flight upload aborts it, restores the draft and keeps the file ready", async () => {
	const result = renderHook(() => useChatDraft("alice", "cancel"));
	await waitFor(() => expect(result.result.current.loaded).toBe(true));
	act(() => {
		result.result.current.setText("slow upload");
		result.result.current.addFiles([new File(["text"], "notes.txt", { type: "text/plain" })]);
	});
	let reject!: (error: unknown) => void;
	let signal!: AbortSignal | undefined;
	local.upload.mockImplementation(
		(_file: File, _nonce: string, next?: AbortSignal) =>
			new Promise((_resolve, fail) => {
				signal = next;
				reject = fail;
			}),
	);
	const send = vi.fn();
	let pending!: Promise<unknown>;
	act(() => {
		pending = result.result.current.submit(send);
	});
	await waitFor(() => expect(local.upload).toHaveBeenCalledOnce());
	expect(result.result.current.sending).toBe(true);
	expect(result.result.current.canDiscardDraft()).toBe(false);
	expect(signal).toBeInstanceOf(AbortSignal);
	act(() => result.result.current.cancelSend());
	expect(signal?.aborted).toBe(true);
	await act(async () => {
		const abort = new Error("aborted");
		abort.name = "AbortError";
		reject(abort);
		await pending;
	});
	expect(send).not.toHaveBeenCalled();
	expect(result.result.current.sending).toBe(false);
	expect(result.result.current.text).toBe("slow upload");
	expect(result.result.current.files[0]?.status).toBe("ready");
	expect(result.result.current.error).toBe("");
	local.upload.mockResolvedValue({
		id: "att_uploaded",
		kind: "file",
		name: "notes.txt",
		mimeType: "text/plain",
		size: 4,
	});
	await act(() => result.result.current.submit(send));
	expect(send).toHaveBeenCalledOnce();
});

test("cache risk survives a send refusal and clears only after saving the latest draft", async () => {
	const { result } = renderHook(() => useChatDraft("alice", "cache"));
	await waitFor(() => expect(result.current.loaded).toBe(true));
	local.failWrite.mockReturnValue(true);
	await act(async () => result.current.setText("keep this"));
	expect(result.current.cacheFailed).toBe(true);
	await act(() => result.current.submit(vi.fn().mockRejectedValue(new Error("no receipt"))));
	expect(result.current.error).toBe("chat.sendPreserved");
	expect(result.current.cacheFailed).toBe(true);
	local.failWrite.mockReturnValue(false);
	await act(async () => result.current.setText("edited"));
	expect(result.current.cacheFailed).toBe(false);
	expect(result.current.error).toBe("");
	expect(local.values.get("draft:alice:cache")).toMatchObject({ text: "edited" });
});

test("a late write failure cannot re-open the warning for a newer saved draft", async () => {
	const { result } = renderHook(() => useChatDraft("alice", "late"));
	await waitFor(() => expect(result.current.loaded).toBe(true));
	let fail!: () => void;
	local.waitWrite.mockReturnValueOnce(
		new Promise<void>((_, reject) => {
			fail = () => reject(new Error("stale"));
		}),
	);
	act(() => result.current.setText("first"));
	await act(async () => result.current.setText("next"));
	await act(async () => fail());
	expect(result.current.cacheFailed).toBe(false);
	expect(result.current.error).toBe("");
});

test("retry after the second upload fails reuses the first receipt and never sends a partial batch", async () => {
	const { result } = renderHook(() => useChatDraft("alice", "retry"));
	await waitFor(() => expect(result.current.loaded).toBe(true));
	act(() => result.current.addFiles([new File(["a"], "a.txt"), new File(["b"], "b.txt")]));
	local.upload
		.mockResolvedValueOnce({ id: "a" })
		.mockRejectedValueOnce(new Error("network"))
		.mockResolvedValueOnce({ id: "b" });
	const send = vi.fn().mockResolvedValue({});
	await act(() => result.current.submit(send));
	expect(send).not.toHaveBeenCalled();
	expect(result.current.files.map((file) => file.status)).toEqual(["ready", "failed"]);
	await act(() => result.current.submit(send));
	expect(local.upload.mock.calls.map(([file]) => file.name)).toEqual(["a.txt", "b.txt", "b.txt"]);
	expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ attachmentIds: ["a", "b"] }));
	expect(result.current.error).toBe("");
});

test("an expired file receipt is discarded and retried explicitly using the original nonces", async () => {
	const { ApiError } = await import("@yonder/api-client");
	const { result } = renderHook(() => useChatDraft("alice", "expired"));
	await waitFor(() => expect(result.current.loaded).toBe(true));
	act(() => result.current.addFiles([new File(["a"], "a.txt")]));
	const send = vi
		.fn()
		.mockRejectedValueOnce(new Error("lost receipt"))
		.mockRejectedValueOnce(new ApiError({ code: "upload_invalid", status: 400, message: "expired" }))
		.mockResolvedValue({});
	await act(() => result.current.submit(send));
	await act(() => result.current.submit(send));
	expect(local.upload).toHaveBeenCalledOnce();
	expect(send).toHaveBeenCalledTimes(2);
	expect(result.current.files[0]?.uploaded).toBeUndefined();
	await act(() => result.current.submit(send));
	expect(local.upload).toHaveBeenCalledTimes(2);
	expect(local.upload.mock.calls[1]?.[1]).toBe(local.upload.mock.calls[0]?.[1]);
	expect(send.mock.calls[2]?.[0].clientNonce).toBe(send.mock.calls[0]?.[0].clientNonce);
});

test("a failed cache write and send survive a round trip through another chat with the same retry nonce", async () => {
	const { result, rerender } = renderHook((scope: string) => useChatDraft("alice", scope), { initialProps: "main" });
	await waitFor(() => expect(result.current.loaded).toBe(true));
	await act(async () => result.current.setText("earlier text on disk"));
	local.failWrite.mockReturnValue(true);
	await act(async () => result.current.setText("latest correction"));
	const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
	await act(() => result.current.submit(send));
	rerender("item");
	await waitFor(() => expect(result.current.loaded).toBe(true));
	expect(result.current.text).toBe("");
	rerender("main");
	await waitFor(() => expect(result.current.loaded).toBe(true));
	expect(result.current.text).toBe("latest correction");
	expect(result.current.cacheFailed).toBe(true);
	local.failWrite.mockReturnValue(false);
	await act(() => result.current.submit(send));
	expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0]);
	expect(result.current.text).toBe("");
	expect(result.current.cacheFailed).toBe(false);
	expect(local.values.get("draft:alice:main")).toMatchObject({ text: "" });
});

test("an unsaved draft cannot return after the same user starts a new session", async () => {
	const { result, rerender } = renderHook(() => useChatDraft("alice", "main"));
	await waitFor(() => expect(result.current.loaded).toBe(true));
	local.failWrite.mockReturnValue(true);
	await act(async () => result.current.setText("private"));
	local.generation++;
	rerender();
	await waitFor(() => expect(result.current.loaded).toBe(true));
	expect(result.current.text).toBe("");
	expect(result.current.cacheFailed).toBe(false);
});

test("only an unchanged loaded draft in the current session can be discarded before restarting", async () => {
	const { result, rerender } = renderHook((scope: string) => useChatDraft("alice", scope), { initialProps: "a" });
	expect(result.current.canDiscardDraft()).toBe(false);
	await waitFor(() => expect(result.current.loaded).toBe(true));
	local.failWrite.mockReturnValue(true);
	const empty = result.current.canDiscardDraft;
	await act(async () => expect(await result.current.preserveBeforeReload()).toBe(false));
	expect(empty()).toBe(true);
	await act(async () => result.current.setText("仅此一条"));
	expect(empty()).toBe(false);
	const beforeSwitch = result.current.canDiscardDraft;
	rerender("b");
	expect(beforeSwitch()).toBe(false);
	await waitFor(() => expect(result.current.loaded).toBe(true));
	expect(result.current.canDiscardDraft()).toBe(true);
	local.generation++;
	expect(result.current.canDiscardDraft()).toBe(false);
});
