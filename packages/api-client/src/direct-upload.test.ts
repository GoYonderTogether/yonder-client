import { createHash } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { ApiClient } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

const size = 512 * 1024;
const file = new File([new Uint8Array(size)], "pic.jpg", { type: "image/jpeg" });
const attachment = { id: "a", name: file.name, size, mimeType: file.type, kind: "image" };
const part = (number: number) => ({ number, url: `https://storage.test/${number}?signature=test` });
const plan = { kind: "direct", partSize: size / 4, parts: [part(2)], uploadToken: "ticket" };
function setup(...responses: Response[]) {
	const request = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(responses.shift() as Response));
	const client = new ApiClient({
		baseUrl: "https://api.test",
		appVersion: "test",
		clientKind: "shell",
		tokens: { getAccessToken: () => "session", setAccessToken: () => {} },
		fetch: request,
	});
	const put = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response()));
	vi.stubGlobal("fetch", put);
	return { api: createEndpoints(client), client, request, put };
}
afterEach(() => vi.unstubAllGlobals());

test("chat refreshes an expired ticket once and uploads only missing slices without API credentials", async () => {
	const { api, request, put } = setup(
		Response.json(plan),
		Response.json({ ...plan, parts: [part(4)], uploadToken: "fresh" }),
		Response.json(attachment),
	);
	put.mockResolvedValueOnce(new Response(null, { status: 403 }));
	await expect(api.uploadAttachment(file, "nonce")).resolves.toEqual(attachment);
	expect(request.mock.calls.map(([url]) => url)).toEqual(
		["start", "start", "commit"].map((step) => `https://api.test/v1/attachments/direct/${step}`),
	);
	const [start, renew, commit] = request.mock.calls.map(([, init]) => {
		expect(new Headers(init.headers).get("idempotency-key")).toBe("nonce");
		return JSON.parse(String(init.body));
	});
	expect(start).toEqual({
		name: file.name,
		mimeType: file.type,
		size,
		sha256: createHash("sha256").update(new Uint8Array(size)).digest("hex"),
		clientNonce: "nonce",
	});
	expect(renew).toEqual(start);
	expect(commit).toEqual({ uploadToken: "fresh", clientNonce: "nonce" });
	expect(put.mock.calls.map(([url]) => url)).toEqual([part(2).url, part(4).url]);
	for (const [, init] of put.mock.calls) {
		expect(init).toMatchObject({
			method: "PUT",
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
		});
		expect(init.headers).toBeUndefined();
		expect(init.body).toMatchObject({ size: plan.partSize, type: "" });
	}
});

test("a fully uploaded connector command commits without PUT or nonce", async () => {
	const { api, request, put } = setup(Response.json({ ...plan, parts: [] }), Response.json(attachment));
	using read = vi.spyOn(file, "arrayBuffer");
	await api.uploadConnectorAttachment("cmd/1", file, new AbortController().signal, "a".repeat(64));
	expect(read).not.toHaveBeenCalled();
	expect(JSON.parse(String(request.mock.calls[0]?.[1].body)).sha256).toBe("a".repeat(64));
	expect(put).not.toHaveBeenCalled();
	for (const [url, init] of request.mock.calls) {
		expect(url).toContain("/v1/connector-commands/cmd%2F1/attachment/direct/");
		expect(JSON.parse(String(init.body))).not.toHaveProperty("clientNonce");
		expect(new Headers(init.headers).has("idempotency-key")).toBe(false);
	}
});

test("small files skip direct negotiation", async () => {
	const { api, request } = setup(Response.json(attachment));
	await api.uploadAttachment(new File([file.slice(1)], "small"), "small");
	expect(request.mock.calls[0]?.[1].body).toBeInstanceOf(FormData);
});

test.each([404, 405, 501, 200])("legacy start response %i uses the original authorized endpoint", async (status) => {
	const body =
		status === 404
			? { error: { code: "not_found", message: "no such endpoint" } }
			: status === 405
				? { error: { code: "invalid_request", message: "method not allowed" } }
				: { kind: "relay" };
	const { api, request } = setup(Response.json(body, { status }), Response.json(attachment));
	await api.uploadAttachment(file, "nonce");
	const [url, init] = request.mock.calls[1] ?? [];
	expect(url).toBe("https://api.test/v1/attachments");
	expect(new Headers(init?.headers).get("authorization")).toBe("Bearer session");
	expect((init?.body as FormData | undefined)?.get("clientNonce")).toBe("nonce");
});

test("denied start and ambiguous commit never relay", async () => {
	for (const responses of [
		[new Response(null, { status: 403 })],
		[Response.json({ error: { code: "not_found", message: "not_found" } }, { status: 404 })],
		[Response.json({ error: { code: "not_found", details: { reason: "permission_denied" } } }, { status: 404 })],
		[Response.json(plan), Response.json({ id: "incomplete" })],
		[Response.json(plan), new Response(null, { status: 404 })],
	]) {
		const { api, request } = setup(...responses);
		await expect(
			api.uploadConnectorAttachment("cmd", file, new AbortController().signal, "a".repeat(64)),
		).rejects.toThrow();
		expect(request).toHaveBeenCalledTimes(responses.length);
	}
});

test("reject the whole plan before sending any bytes, without exposing a URL", async () => {
	for (const invalid of [
		part(2),
		part(0),
		part(5),
		{ number: 1, url: "http://storage.test/private" },
		{ number: 1, url: "private" },
	]) {
		const { api, put } = setup(Response.json({ ...plan, parts: [part(2), invalid] }));
		await expect(api.uploadAttachment(file, "nonce")).rejects.toThrow(/^invalid upload response$/);
		expect(put).not.toHaveBeenCalled();
	}
});

test("aborting a PUT cancels its siblings and suppresses commit", async () => {
	const { api, request, put } = setup(Response.json({ ...plan, parts: [1, 2, 3, 4].map(part) }));
	const controller = new AbortController();
	put.mockImplementation(
		(_, init) =>
			new Promise((_, reject) => {
				init.signal?.addEventListener("abort", () => reject(new Error("cancelled")));
				queueMicrotask(() => controller.abort());
			}),
	);
	await expect(api.uploadAttachment(file, "nonce", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
	expect(put).toHaveBeenCalledTimes(3);
	expect(put.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true);
	expect(request).toHaveBeenCalledTimes(1);
});

test("transient network loss retries one part and account change prevents commit", async () => {
	const { api, client, request, put } = setup(Response.json(plan));
	put.mockRejectedValueOnce(new Error("network")).mockImplementationOnce(async () => {
		await client.clearTokens();
		return new Response();
	});
	await expect(api.uploadAttachment(file, "nonce")).rejects.toMatchObject({ name: "AbortError" });
	expect(put).toHaveBeenCalledTimes(2);
	expect(request).toHaveBeenCalledTimes(1);
});

test("repeated storage rejection never falls back or repeats the renewal", async () => {
	const { api, request, put } = setup(Response.json(plan), Response.json(plan));
	put.mockImplementation(async () => new Response(null, { status: 403 }));
	await expect(api.uploadAttachment(file, "nonce")).rejects.toThrow("invalid upload response");
	expect(put).toHaveBeenCalledTimes(2);
	expect(request).toHaveBeenCalledTimes(2);
});

test("a malformed start body cannot expose its contents", async () => {
	const { api, request, put } = setup(new Response("private"));
	await expect(api.uploadAttachment(file, "nonce")).rejects.toThrow(/^invalid upload response$/);
	expect(put).not.toHaveBeenCalled();
	expect(request).toHaveBeenCalledTimes(1);
});

test("connectors without a native preview digest relay directly without reading the file", async () => {
	const { api, request, put } = setup(Response.json(attachment));
	using read = vi.spyOn(file, "arrayBuffer");
	await api.uploadConnectorAttachment("cmd", file, new AbortController().signal);
	expect(read).not.toHaveBeenCalled();
	expect(put).not.toHaveBeenCalled();
	expect(request).toHaveBeenCalledOnce();
	expect(request.mock.calls[0]?.[0]).toBe("https://api.test/v1/connector-commands/cmd/attachment");
	expect(request.mock.calls[0]?.[1].body).toBeInstanceOf(FormData);
});
