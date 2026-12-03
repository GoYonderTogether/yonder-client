import { expect, test, vi } from "vitest";
import { ApiClient, NetworkError } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

test("an image-only item write times out and a caller can still cancel an upload", async () => {
	vi.useFakeTimers();
	const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(() => {}));
	const api = createEndpoints(
		new ApiClient({
			baseUrl: "https://chat.test",
			appVersion: "test",
			clientKind: "shell",
			tokens: { getAccessToken: () => null, setAccessToken: () => {} },
			fetch,
		}),
	);
	try {
		const body = { type: "text", body: "", clientNonce: "item", attachmentIds: ["photo"] } as const;
		const item = api.createItem({ ...body, attachmentIds: [...body.attachmentIds] }).catch((error: unknown) => error);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(await item).toBeInstanceOf(NetworkError);
		const [url, request] = fetch.mock.calls[0] ?? [];
		expect(url).toBe("https://chat.test/v1/items");
		expect(JSON.parse(String(request?.body))).toEqual(body);
		expect(new Headers(request?.headers).get("idempotency-key")).toBe(body.clientNonce);
		expect(request?.signal?.aborted).toBe(true);

		const controller = new AbortController();
		const upload = api.uploadAttachment(new File(["image bytes"], "photo.heic"), "upload", controller.signal);
		const cancelled = expect(upload).rejects.toMatchObject({ name: "AbortError" });
		controller.abort();
		await cancelled;
		expect(fetch.mock.calls[1]?.[1].signal?.aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});
