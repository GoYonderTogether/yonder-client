import { createServer } from "node:http";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mobileBackgroundTasks } from "./background-tasks.ts";
import { PRODUCTION_API_ORIGIN } from "./config.ts";

type TaskRequest = {
	id: string;
	number: number;
	data: string;
	parts: { url: string; number: number }[];
	relay: { headers: Record<string, string>; url: string; count: number };
};
const invoke = vi.hoisted(() => vi.fn<(command: string, args: { request: TaskRequest }) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
	vi.stubGlobal("document", { documentElement: { lang: "zh-CN" } });
	vi.stubGlobal(
		"FileReader",
		class {
			result = "";
			onload?: () => void;
			async readAsDataURL(blob: Blob) {
				this.result = `data:;base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
				this.onload?.();
			}
		},
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	invoke.mockReset();
});

function setup(...responses: Response[]) {
	const request = vi.fn(async () => responses.shift() as Response);
	let session: string | null = "first";
	const client = new ApiClient({
		clientKind: "shell",
		baseUrl: PRODUCTION_API_ORIGIN,
		appVersion: "1",
		tokens: {
			getAccessToken: () => session,
			setAccessToken: (token) => {
				session = token;
			},
		},
		backgroundTasks: mobileBackgroundTasks,
		refreshAccessToken: async () => "second",
		fetch: request,
	});
	return { client, api: createEndpoints(client), request };
}
const small = new File(["hello"], "photo.jpg", { type: "image/jpeg" });

test("the relay round-trips multipart bytes and the stable nonce through HTTP, including a 401 rotation", async () => {
	const bytes = Buffer.alloc(2 * 1024 * 1024 + 5, 0xe2);
	const file = new File([bytes], "a.jpg", { type: "image/jpeg" });
	const attachment = { id: "att", name: file.name, size: file.size, mimeType: file.type, kind: "image" };
	const seen: {
		auth: string | undefined;
		cookie: string | undefined;
		key: string | undefined;
		body: Buffer;
		contentType: string;
	}[] = [];
	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk);
		seen.push({
			auth: req.headers.authorization,
			cookie: req.headers.cookie,
			key: req.headers["idempotency-key"]?.toString(),
			body: Buffer.concat(chunks),
			contentType: req.headers["content-type"] ?? "",
		});
		res.statusCode = seen.length === 1 ? 401 : 200;
		res.end(JSON.stringify(seen.length === 1 ? {} : attachment));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("missing address");
		const staged = new Map<string, Buffer[]>();
		// Only replace the platform transport. The real client and bridge supply every request field.
		invoke.mockImplementation(async (command, { request }) => {
			if (command === "plugin:background-tasks|stage") {
				const chunks = staged.get(request.id) ?? [];
				chunks[request.number - 1] = Buffer.from(request.data, "base64");
				staged.set(request.id, chunks);
				return { status: "ok" };
			}
			if (
				command !== "plugin:background-tasks|run" ||
				request.parts.length ||
				request.relay.count !== 2 ||
				request.relay.url !== `${PRODUCTION_API_ORIGIN}/v1/attachments`
			)
				throw new Error("bad request");
			const res = await fetch(`http://127.0.0.1:${address.port}/v1/attachments`, {
				method: "POST",
				headers: request.relay.headers,
				body: Buffer.concat(staged.get(request.id) ?? []),
			});
			return { status: "ok", code: res.status, body: await res.text() };
		});
		const { api, request } = setup(Response.json({ kind: "relay" }));
		await expect(api.uploadAttachment(file, "nonce")).resolves.toEqual(attachment);
		expect(request).toHaveBeenCalledTimes(1);
		expect(seen.map((r) => r.auth)).toEqual(["Bearer first", "Bearer second"]);
		for (const r of seen) {
			expect(r.cookie).toBeUndefined();
			expect(r.key).toBe("nonce");
			const form = await new Response(new Uint8Array(r.body), {
				headers: { "content-type": r.contentType },
			}).formData();
			expect(form.get("clientNonce")).toBe("nonce");
			const part = form.get("file") as File;
			expect(part.name).toBe(file.name);
			expect(Buffer.from(await part.arrayBuffer()).equals(bytes)).toBe(true);
		}
	} finally {
		server.close();
	}
});
test("a new session cancels the running task, ignoring a late receipt and never replaying", async () => {
	const { api, request, client } = setup();
	let complete: (value: unknown) => void = () => {};
	invoke.mockImplementation(async (command) => {
		if (command.endsWith("|run"))
			return new Promise((resolve) => {
				complete = resolve;
			});
		return { status: "ok" };
	});
	const result = api.uploadAttachment(small, "nonce");
	await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
	client.setSession({ accessToken: "new" });
	expect(invoke.mock.calls[2]).toEqual([
		"plugin:background-tasks|cancel",
		{ request: { id: invoke.mock.calls[1]?.[1].request.id } },
	]);
	complete({ status: "ok", code: 200, body: "{}" });
	await expect(result).rejects.toMatchObject({ name: "AbortError" });
	expect(request).not.toHaveBeenCalled();
});
test("only an unsupported handoff falls back to fetch, not an ambiguous native POST", async () => {
	const { api, request } = setup(Response.json({ id: "fallback" }));
	invoke.mockResolvedValueOnce({ status: "unsupported" }).mockResolvedValue({ status: "ok" });
	await expect(api.uploadAttachment(small, "nonce")).resolves.toEqual({ id: "fallback" });
	invoke.mockResolvedValueOnce({ status: "ok" }).mockRejectedValueOnce(new Error("private"));
	await expect(api.uploadAttachment(small, "nonce")).rejects.toMatchObject({ name: "NetworkError" });
	expect(request).toHaveBeenCalledTimes(1);
});
test("an expired native ticket only stages missing parts before a replan and a single commit", async () => {
	const url = "https://media.yonder.zethai.cn/example";
	const file = new File([Buffer.alloc(512 * 1024)], "file.bin");
	const plan = { kind: "direct", partSize: file.size / 2, parts: [{ number: 2, url }], uploadToken: "ticket" };
	const attachment = {
		id: "att",
		name: file.name,
		size: file.size,
		mimeType: "application/octet-stream",
		kind: "file",
	};
	const { api, request } = setup(Response.json(plan), Response.json({ ...plan, parts: [] }), Response.json(attachment));
	invoke.mockImplementation(async (command) => ({ status: command.endsWith("|run") ? "expired" : "ok" }));
	await expect(api.uploadAttachment(file, "nonce")).resolves.toEqual(attachment);
	expect(invoke.mock.calls.map(([command]) => command)).toEqual([
		"plugin:background-tasks|stage",
		"plugin:background-tasks|run",
		"plugin:background-tasks|cancel",
	]);
	expect(invoke.mock.calls[0]?.[1].request.number).toBe(2);
	expect(invoke.mock.calls[1]?.[1].request).not.toHaveProperty("relay");
	expect(request).toHaveBeenCalledTimes(3);
});

test("only HTTPS OSS bucket and fixed media destinations reach the native bridge", async () => {
	const upload = (url: string) =>
		mobileBackgroundTasks.upload({
			file: small,
			parts: [{ number: 1, url }],
			partSize: 5,
			signal: new AbortController().signal,
		});
	for (const url of [
		"https://other.aliyuncs.com/x",
		"https://bucket.oss.aliyuncs.com:443/parts",
		"https://bucket.oss.aliyuncs.com.external.test/parts",
		"https://somebody@bucket.oss-cn-test.aliyuncs.com/parts",
		"https://media.yonder.zethai.cn/parts#frag",
		"https://media.yonder.zethai.cn@elsewhere.test/parts",
		"http://bucket.oss.aliyuncs.com/parts",
	])
		await expect(upload(url)).resolves.toBe("unsupported");
	expect(invoke).not.toHaveBeenCalled();
	invoke.mockResolvedValue({ status: "ok" });
	for (const url of [
		"https://bucket.oss.aliyuncs.com/parts",
		"https://bucket.oss-cn-test.aliyuncs.com/parts",
		"https://media.yonder.zethai.cn/parts",
	])
		await expect(upload(url)).resolves.toBe("ok");
	expect(invoke).toHaveBeenCalledTimes(6);
});

test("an abort while staging does not start a native operation or replay over fetch", async () => {
	const { api, request } = setup();
	const controller = new AbortController();
	invoke.mockImplementation(async (command) => {
		if (command.endsWith("|stage")) controller.abort();
		return { status: "ok" };
	});
	await expect(api.uploadAttachment(small, "nonce", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
	expect(invoke.mock.calls.some(([cmd]) => cmd.endsWith("|run"))).toBe(false);
	expect(invoke.mock.calls.some(([cmd]) => cmd.endsWith("|cancel"))).toBe(true);
	expect(request).not.toHaveBeenCalled();
});

test("a configured HTTPS origin may request relay, with native refusal returning to fetch", async () => {
	vi.stubEnv("VITE_API_BASE", "https://configured.example.test/");
	try {
		const relay = (url: string) =>
			mobileBackgroundTasks.relay({ url, headers: {}, body: new FormData(), signal: new AbortController().signal });
		for (const url of [
			"https://other.example.test/v1/attachments",
			"https://configured.example.test/v1/attachments?x=1",
			"https://configured.example.test/v1/attachments/extra",
		])
			await expect(relay(url)).resolves.toBeUndefined();
		expect(invoke).not.toHaveBeenCalled();
		invoke.mockImplementation(async (command) => ({ status: command.endsWith("|run") ? "unsupported" : "ok" }));
		await expect(relay("https://configured.example.test/v1/attachments")).resolves.toBeUndefined();
		expect(invoke.mock.calls.map(([command]) => command)).toContain("plugin:background-tasks|run");
	} finally {
		vi.unstubAllEnvs();
	}
});
