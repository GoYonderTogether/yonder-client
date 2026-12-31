/**
 * The API client: the one place that decides how a request is shaped, when to refresh, and how a
 * failure becomes a typed error. Tested against a stubbed `fetch`, so the assertions are about
 * requests and decisions rather than a server.
 */
import { describe, expect, test, vi } from "vitest";
import type { TokenStore } from "./client.ts";
import { ApiClient, ApiError, NetworkError } from "./client.ts";
import { createEndpoints } from "./endpoints.ts";

/** The token store the web uses: the access token in memory, no refresh token (the cookie has it). */
function createMemoryTokenStore(): TokenStore {
	let accessToken: string | null = null;
	return {
		getAccessToken: () => accessToken,
		setAccessToken(token) {
			accessToken = token;
		},
	};
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "content-type": "application/json" },
		...init,
	});
}

function errorResponse(code: string, status: number, extra: Record<string, unknown> = {}): Response {
	return jsonResponse(
		{ error: { code, message: "nope", messageKey: `errors.${code}`, requestId: "req_1", traceId: "tr_1", ...extra } },
		{ status },
	);
}

function client(
	fetchImpl: typeof fetch,
	tokens = createMemoryTokenStore(),
	kind: "web" | "shell" | "miniprogram" = "web",
) {
	return new ApiClient({
		baseUrl: "https://api.test",
		tokens,
		clientKind: kind,
		appVersion: "1.2.3",
		fetch: fetchImpl,
	});
}

describe("connector result delivery", () => {
	test.each(["recover", "network", "cancel", "expired", "revoked", "switched", "gone", "unavailable"])(
		"only a live command may retry a network failure once (%s)",
		async (mode) => {
			vi.useFakeTimers();
			try {
				const send = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ ok: true }));
				const api = client(send as unknown as typeof fetch);
				const abort = new AbortController();
				const deadline = Date.now() + (mode === "expired" ? 10 : 5000);
				if (mode === "gone" || mode === "unavailable")
					send.mockResolvedValueOnce(errorResponse("internal", mode === "gone" ? 410 : 503));
				else send.mockRejectedValueOnce(new TypeError("lost"));
				if (mode === "network") send.mockRejectedValueOnce(new TypeError("lost"));
				let granted = true;
				const result = createEndpoints(api)
					.submitConnectorResult(
						"cmd/1",
						{ ok: false, error: "cancelled" },
						{
							signal: abort.signal,
							expiresAt: deadline,
							stillAllowed: () => granted,
						},
					)
					.catch((error) => error);
				await vi.advanceTimersByTimeAsync(1);
				if (mode === "switched") await api.setSession({ accessToken: "other" });
				if (mode === "cancel") abort.abort();
				if (mode === "revoked") granted = false;
				await vi.advanceTimersByTimeAsync(1000);
				const retry = mode === "recover" || mode === "network";
				expect(send).toHaveBeenCalledTimes(retry ? 2 : 1);
				for (const [url, init] of send.mock.calls) {
					expect(url).toBe("https://api.test/v1/connector-commands/cmd%2F1/result");
					expect(init?.method).toBe("POST");
					expect(init?.body).toBe(JSON.stringify({ ok: false, error: "cancelled" }));
					expect(init?.signal).toBe(abort.signal);
				}
				if (mode === "recover") expect(await result).toEqual({ ok: true });
				else expect(await result).toBeInstanceOf(Error);
			} finally {
				vi.useRealTimers();
			}
		},
	);
});

describe("requests", () => {
	test("sends the access token and the client headers", async () => {
		const tokens = createMemoryTokenStore();
		tokens.setAccessToken("token-1");
		const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
		await client(fetchImpl as unknown as typeof fetch, tokens).request("/v1/me");

		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		const headers = new Headers(init.headers);
		expect(url).toBe("https://api.test/v1/me");
		expect(headers.get("authorization")).toBe("Bearer token-1");
		expect(headers.get("x-client-version")).toBe("1.2.3");
		expect(headers.get("x-client-platform")).toBe("web");
		expect(headers.get("x-request-id")).toBeTruthy();
		expect(init.credentials).toBe("include");
	});

	test("a shell marks itself, so the server returns the refresh token in the body", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
		await client(fetchImpl as unknown as typeof fetch, createMemoryTokenStore(), "shell").request("/v1/me");
		const headers = new Headers((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
		expect(headers.get("x-yonder-client")).toBe("shell");
		expect(headers.get("x-client-platform")).toBe("desktop");
	});

	test("a mini program identifies its transport for token delivery", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
		await client(fetchImpl as unknown as typeof fetch, createMemoryTokenStore(), "miniprogram").request("/v1/me");
		const headers = new Headers((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
		expect(headers.get("x-yonder-client")).toBe("miniprogram");
		expect(headers.get("x-client-platform")).toBe("miniprogram");
	});

	test("an unauthenticated call sends no bearer token", async () => {
		const tokens = createMemoryTokenStore();
		tokens.setAccessToken("token-1");
		const fetchImpl = vi.fn(async () => jsonResponse({ ok: true }));
		await client(fetchImpl as unknown as typeof fetch, tokens).request("/v1/auth/code", {
			body: { target: "+8613800138000" },
			authenticated: false,
		});
		const headers = new Headers((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
		expect(headers.get("authorization")).toBeNull();
	});
});

test("authenticates the catalog and preserves one order key across refresh, not across purchases", async () => {
	const tokens = createMemoryTokenStore();
	tokens.setAccessToken("initial");
	const orders: Headers[] = [];
	const api = createEndpoints(
		client(async (url, init) => {
			const headers = new Headers(init?.headers);
			if (String(url).endsWith("/v1/auth/refresh")) return jsonResponse({ accessToken: "fresh" });
			if (String(url).endsWith("/v1/billing/catalog")) {
				expect(headers.get("authorization")).toBe("Bearer initial");
				return jsonResponse({ products: [] });
			}
			expect(url).toBe("https://api.test/v1/billing/orders");
			expect(init?.method).toBe("POST");
			expect(JSON.parse(String(init?.body))).toEqual({ productId: "sample", provider: "alipay" });
			orders.push(headers);
			return orders.length === 1 ? errorResponse("unauthorized", 401) : jsonResponse({ id: "sample_order" });
		}, tokens),
	);
	const { signal } = new AbortController();
	await api.billingCatalog(signal);
	await api.createBillingOrder("sample", "alipay", signal);
	await api.createBillingOrder("sample", "alipay", signal);
	expect(orders.map((h) => h.get("authorization"))).toEqual(["Bearer initial", "Bearer fresh", "Bearer fresh"]);
	const [initial, retry, next] = orders.map((h) => h.get("idempotency-key"));
	expect(initial).toBeTruthy();
	expect(retry).toBe(initial);
	expect(next).toBeTruthy();
	expect(next).not.toBe(initial);
});

describe("errors", () => {
	test("an unavailable memory file route exposes the response's real reason", async () => {
		const fetchImpl = async () => errorResponse("not_found", 404, { message: "Memory file endpoint is unavailable" });
		const api = createEndpoints(client(fetchImpl));
		await expect(api.memoryFile("/me/impression.md")).rejects.toMatchObject({
			status: 404,
			code: "not_found",
			message: "Memory file endpoint is unavailable",
		});
	});
	test("a business error is an ApiError with its code, details and request id", async () => {
		const fetchImpl = async () => errorResponse("code_invalid", 422, { details: { remainingAttempts: 3 } });
		const failure = await client(fetchImpl as unknown as typeof fetch)
			.request("/v1/auth/sign-in", { body: {}, authenticated: false })
			.catch((error: unknown) => error);

		expect(failure).toBeInstanceOf(ApiError);
		const apiError = failure as ApiError;
		expect(apiError.code).toBe("code_invalid");
		expect(apiError.status).toBe(422);
		expect(apiError.details).toEqual({ remainingAttempts: 3 });
		expect(apiError.requestId).toBe("req_1");
	});

	test("a request that never reaches the server is a NetworkError, not an ApiError", async () => {
		const fetchImpl = async () => {
			throw new TypeError("fetch failed");
		};
		const failure = await client(fetchImpl as unknown as typeof fetch)
			.request("/v1/me")
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(NetworkError);
	});

	test("a malformed error body still yields an ApiError", async () => {
		const fetchImpl = async () => new Response("<html>502</html>", { status: 502 });
		const failure = await client(fetchImpl as unknown as typeof fetch)
			.request("/v1/me")
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(ApiError);
		expect((failure as ApiError).status).toBe(502);
	});
});

test("source joins and leaves forward cancellation without changing their request bodies", async () => {
	const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ sources: [] }));
	const api = createEndpoints(client(fetchImpl));
	const { signal } = new AbortController();
	const body = {
		deviceId: "dev",
		deviceName: "desktop",
		role: "separate_audio",
		sourceKind: "system_audio",
		clientAtMs: 1,
	} as const;
	await api.joinLiveMeetingSource("m", body, signal);
	await api.updateLiveMeetingSource("m", "s", { leave: true }, signal);
	expect(fetchImpl.mock.calls).toEqual([
		[
			"https://api.test/v1/meetings/m/live/sources",
			expect.objectContaining({ method: "POST", body: JSON.stringify(body), signal }),
		],
		[
			"https://api.test/v1/meetings/m/live/sources/s",
			expect.objectContaining({ method: "PATCH", body: '{"leave":true}', signal }),
		],
	]);
	for (const [, request] of fetchImpl.mock.calls) expect(request?.signal).toBe(signal);
});

test("recording receipts append repeated IDs to the existing list route and support cancellation", async () => {
	const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ items: [] }));
	const api = createEndpoints(client(fetchImpl));
	const { signal } = new AbortController();
	await api.meetings("chat/1");
	await api.meetingReceipts("chat/1", ["a_b", "two-three"], signal);
	await api.meetingReceipts("chat/1", ["a_b"], signal, "release");
	const list = "https://api.test/v1/meetings?conversationId=chat%2F1";
	expect(fetchImpl.mock.calls).toEqual([
		[list, expect.objectContaining({ method: "GET" })],
		[
			`${list}&view=receipt&clientRecordingId=a_b&clientRecordingId=two-three`,
			expect.objectContaining({ method: "GET", signal }),
		],
		[`${list}&view=receipt&purpose=release&clientRecordingId=a_b`, expect.objectContaining({ method: "GET", signal })],
	]);
	expect(fetchImpl.mock.calls[1]?.[1]?.signal).toBe(signal);
});

test("receipt requests reject missing, malformed or excessive IDs before fetching", async () => {
	const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ items: [] }));
	const api = createEndpoints(client(fetchImpl));
	const { signal } = new AbortController();
	for (const ids of [[], [""], ["a", "two&three"], ["x".repeat(129)], Array(25).fill("clip")]) {
		expect(() => api.meetingReceipts("chat", ids, signal)).toThrow(RangeError);
	}
	expect(fetchImpl).not.toHaveBeenCalled();
	const ids = Array.from({ length: 24 }, (_, i) => String(i).padStart(128, "x"));
	await api.meetingReceipts("chat", ids, signal);
	expect(new URL(String(fetchImpl.mock.calls[0]?.[0])).searchParams.getAll("clientRecordingId")).toEqual(ids);
});

test("a missing recording-linked entry never retries without its scope", async () => {
	const fetchImpl = vi.fn<typeof fetch>(async () => errorResponse("not_found", 404));
	const api = createEndpoints(client(fetchImpl));
	const { signal } = new AbortController();
	await expect(
		api.memoryEntry("card/#", { meetingId: "meeting?1", personId: "person&2" }, signal),
	).rejects.toMatchObject({
		status: 404,
	});
	expect(fetchImpl).toHaveBeenCalledTimes(1);
	expect(fetchImpl).toHaveBeenCalledWith(
		"https://api.test/v1/memory/entries/card%2F%23?meetingId=meeting%3F1&personId=person%262",
		expect.objectContaining({ method: "GET", signal }),
	);
});

test("memory routes use the specified HTTP methods, query parameters and bodies", async () => {
	const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
	const api = createEndpoints(client(fetchImpl));
	const path = "/sources/recordings/文 档?#.md";
	const prefix = "/sources/recordings/";
	const edit = { path, content: "# Notes", expectedVersion: 2 };
	const visibility = { path, visibility: "public" } as const;
	const revert = { path, version: 1 };
	const move = { from: "/archive/notes/a.md", to: "/notes/a.md" };
	const answer = { optionId: "home" };
	const card = "mem_01K00000000000000000000000";
	await Promise.all([
		api.answerMemoryQuestion(card, answer),
		api.memoryEntry(card),
		api.memoryDays("2026-11-18", "Asia/Singapore"),
		api.memoryDays("2026-11-18", "Asia/Singapore", { spans: true }),
		api.memoryFiles(),
		api.memoryFiles(prefix),
		api.memoryFile(path),
		api.updateMemoryFile(edit),
		api.updateMemoryFileVisibility(visibility),
		api.deleteMemoryFile(path),
		api.memoryFileRevisions(path),
		api.moveMemoryFile(move),
		api.revertMemoryFile(revert),
	]);
	expect(
		fetchImpl.mock.calls.map(([url, init]) => {
			const { pathname, searchParams } = new URL(String(url));
			return [
				init?.method,
				pathname,
				Object.fromEntries(searchParams),
				init?.body ? JSON.parse(String(init.body)) : null,
			];
		}),
	).toEqual([
		["POST", `/v1/memory/entries/${card}/answer`, {}, answer],
		["GET", `/v1/memory/entries/${card}`, {}, null],
		["GET", "/v1/memory/days", { cursor: "2026-11-18", tz: "Asia/Singapore" }, null],
		["GET", "/v1/memory/days", { cursor: "2026-11-18", tz: "Asia/Singapore", spans: "1" }, null],
		["GET", "/v1/memory/files", {}, null],
		["GET", "/v1/memory/files", { prefix }, null],
		["GET", "/v1/memory/files/content", { path }, null],
		["PUT", "/v1/memory/files/content", {}, edit],
		["PATCH", "/v1/memory/files/visibility", {}, visibility],
		["DELETE", "/v1/memory/files", { path }, null],
		["GET", "/v1/memory/files/revisions", { path }, null],
		["POST", "/v1/memory/files/move", {}, move],
		["POST", "/v1/memory/files/revert", {}, revert],
	]);
});

describe("refresh", () => {
	test("a 401 refreshes once and retries the request", async () => {
		const tokens = createMemoryTokenStore();
		tokens.setAccessToken("stale");
		let calls = 0;
		const fetchImpl = vi.fn(async (url: string) => {
			calls += 1;
			if (String(url).endsWith("/v1/auth/refresh")) return jsonResponse({ accessToken: "fresh", expiresIn: 1800 });
			return calls === 1 ? errorResponse("token_expired", 401) : jsonResponse({ member: { id: "mem_1" } });
		});

		const result = await client(fetchImpl as unknown as typeof fetch, tokens).request<{ member: { id: string } }>(
			"/v1/me",
		);
		expect(result.member.id).toBe("mem_1");
		expect(tokens.getAccessToken()).toBe("fresh");
		expect(fetchImpl).toHaveBeenCalledTimes(3);
	});

	test("a refresh that fails reports the session lost instead of looping", async () => {
		const onSessionLost = vi.fn();
		const tokens = createMemoryTokenStore();
		tokens.setAccessToken("stale");
		const fetchImpl = vi.fn(async (url: string) => {
			if (String(url).endsWith("/v1/auth/refresh")) return errorResponse("refresh_reused", 401);
			return errorResponse("token_expired", 401);
		});
		const api = new ApiClient({
			baseUrl: "https://api.test",
			tokens,
			clientKind: "web",
			appVersion: "1.2.3",
			fetch: fetchImpl as unknown as typeof fetch,
			onSessionLost,
		});

		await expect(api.request("/v1/me")).rejects.toBeInstanceOf(ApiError);
		expect(onSessionLost).toHaveBeenCalledTimes(1);
		// One request, one refresh attempt, no retry of the original.
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	test.each([503, 200])("a temporary refresh response (%s) preserves the stored session", async (status) => {
		const onSessionLost = vi.fn();
		const setRefreshToken = vi.fn();
		const tokens = { ...createMemoryTokenStore(), getRefreshToken: () => "stored", setRefreshToken };
		tokens.setAccessToken("expired");
		const api = new ApiClient({
			baseUrl: "https://api.test",
			tokens,
			clientKind: "shell",
			appVersion: "test",
			fetch: async (url) =>
				url.endsWith("/v1/auth/refresh")
					? new Response("<html>updating</html>", { status })
					: errorResponse("token_expired", 401),
			onSessionLost,
		});

		const refreshError = { status: status === 200 ? 502 : status };
		await expect(api.request("/v1/me")).rejects.toMatchObject(refreshError);
		await expect(api.refreshSession({ throwOnUnavailable: true })).rejects.toMatchObject(refreshError);
		expect(await api.refreshSession()).toBe(false);
		expect(tokens.getAccessToken()).toBe("expired");
		expect(setRefreshToken).not.toHaveBeenCalled();
		expect(onSessionLost).not.toHaveBeenCalled();
	});

	test("concurrent 401s share one refresh, because rotating twice looks like reuse", async () => {
		const tokens = createMemoryTokenStore();
		tokens.setAccessToken("stale");
		let refreshCalls = 0;
		const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
			if (String(url).endsWith("/v1/auth/refresh")) {
				refreshCalls += 1;
				return jsonResponse({ accessToken: "fresh" });
			}
			const authorization = new Headers(init?.headers).get("authorization");
			return authorization === "Bearer fresh" ? jsonResponse({ ok: true }) : errorResponse("token_expired", 401);
		});

		const api = client(fetchImpl as unknown as typeof fetch, tokens);
		await Promise.all([api.request("/v1/me"), api.request("/v1/me/sessions")]);
		expect(refreshCalls).toBe(1);
	});

	test("a shell with no refresh token does not attempt one", async () => {
		const onSessionLost = vi.fn();
		const fetchImpl = vi.fn(async () => errorResponse("unauthenticated", 401));
		const api = new ApiClient({
			baseUrl: "https://api.test",
			tokens: createMemoryTokenStore(),
			clientKind: "shell",
			appVersion: "1.2.3",
			fetch: fetchImpl as unknown as typeof fetch,
			onSessionLost,
		});
		await expect(api.request("/v1/me")).rejects.toBeInstanceOf(ApiError);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(onSessionLost).toHaveBeenCalled();
	});

	test("refreshSession reports whether a session was restored", async () => {
		const restored = client((async () => jsonResponse({ accessToken: "fresh" })) as unknown as typeof fetch);
		expect(await restored.refreshSession()).toBe(true);

		const none = client((async () => errorResponse("unauthenticated", 401)) as unknown as typeof fetch);
		expect(await none.refreshSession()).toBe(false);
	});
});

test("message actions send the contract paths, methods and retry-safe forward nonce", async () => {
	const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ ok: true }));
	const api = createEndpoints(client(fetchImpl));
	await api.recallMessage("m/1");
	await api.deleteMessage("m/1");
	await api.messageFeedback("m/1", null);
	await api.forwardMessage("m/1", { conversationId: "target", clientNonce: "nonce" });
	await api.forwardMessage("m/1", { conversationId: "target", clientNonce: "merge", messageIds: ["m/1", "m/2"] });
	await api.forwardMinutes("rec/1", { conversationId: "target", clientNonce: "minutes" });
	expect(
		fetchImpl.mock.calls.map(([url, init]) => [
			new URL(String(url)).pathname,
			init?.method,
			init?.body,
			new Headers(init?.headers).get("idempotency-key"),
		]),
	).toEqual([
		["/v1/messages/m%2F1/recall", "POST", null, null],
		["/v1/messages/m%2F1", "DELETE", null, null],
		["/v1/messages/m%2F1/feedback", "PUT", '{"value":null}', null],
		["/v1/messages/m%2F1/forward", "POST", '{"conversationId":"target","clientNonce":"nonce"}', "nonce"],
		[
			"/v1/messages/m%2F1/forward-merged",
			"POST",
			'{"conversationId":"target","clientNonce":"merge","messageIds":["m/1","m/2"]}',
			"merge",
		],
		["/v1/meetings/rec%2F1/forward", "POST", '{"conversationId":"target","clientNonce":"minutes"}', "minutes"],
	]);
});

test.each([
	[403, "not_allowed"],
	[404, "not_found"],
	[409, "recall_window_closed"],
])("message actions retain %s %s errors", async (status, code) => {
	const api = createEndpoints(client(async () => errorResponse(code, status)));
	await expect(api.recallMessage("m")).rejects.toMatchObject({ status, code });
});

test("speaker changes patch just the selected recording and speaker", async () => {
	const label = { batch: "1", number: "0", name: "Lin", memberId: "mem_2" };
	const fetchImpl = vi.fn(async () => jsonResponse({ speakerLabels: [label] }));
	const api = createEndpoints(client(fetchImpl as unknown as typeof fetch));
	await expect(api.setMeetingSpeaker("a/b", label)).resolves.toEqual({ speakerLabels: [label] });
	expect(fetchImpl).toHaveBeenCalledWith(
		"https://api.test/v1/meetings/a%2Fb/speaker",
		expect.objectContaining({ method: "PATCH", body: JSON.stringify(label) }),
	);
});
