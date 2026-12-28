import { createServer } from "node:http";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mobileBackgroundTasks } from "./background-tasks.ts";
import { pcm16WavHeader } from "./browser-meeting-wav.ts";
import { PRODUCTION_API_ORIGIN } from "./config.ts";
import { uploadMeetingAudio } from "./upload-meeting-audio.ts";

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
const meetingId = "mtg_01J0Z2K0XYBXK0HFFB1SHK8W1Y";
const small = new File(["hello"], "photo.jpg", { type: "image/jpeg" });

async function loopback(path: string, receipt: object, send: () => Promise<void>, expectedChunks = 2) {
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
		res.end(JSON.stringify(seen.length === 1 ? {} : receipt));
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
				request.relay.count !== expectedChunks ||
				request.relay.url !== `${PRODUCTION_API_ORIGIN}${path}`
			)
				throw new Error("bad request");
			const res = await fetch(`http://127.0.0.1:${address.port}${path}`, {
				method: "POST",
				headers: request.relay.headers,
				body: Buffer.concat(staged.get(request.id) ?? []),
			});
			return { status: "ok", code: res.status, body: await res.text() };
		});
		await send();
		expect(seen.map((r) => r.auth)).toEqual(["Bearer first", "Bearer second"]);
		return seen;
	} finally {
		server.close();
	}
}

test("the relay round-trips multipart bytes and the stable nonce through HTTP, including a 401 rotation", async () => {
	const bytes = Buffer.alloc(2 * 1024 * 1024 + 5, 0xe2);
	const file = new File([bytes], "a.jpg", { type: "image/jpeg" });
	const attachment = { id: "att", name: file.name, size: file.size, mimeType: file.type, kind: "image" };
	const seen = await loopback("/v1/attachments", attachment, async () => {
		const { api, request } = setup(Response.json({ kind: "relay" }));
		await expect(api.uploadAttachment(file, "nonce")).resolves.toEqual(attachment);
		expect(request).toHaveBeenCalledTimes(1);
	});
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
			mobileBackgroundTasks.relay({
				url,
				headers: { "idempotency-key": "nonce" },
				body: new FormData(),
				signal: new AbortController().signal,
			});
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

test.each(["live/", ""])("the %ssegment relay sends WAV bytes with no envelope across a 401", async (prefix) => {
	const bytes = Buffer.alloc(4 * 1024 * 1024, 0xa5);
	bytes.set(pcm16WavHeader(bytes.length - 44));
	const body = new Blob([bytes], { type: "audio/wav" });
	const signal = new AbortController().signal;
	const receipt = prefix
		? { meetingId, nextSegmentIndex: 43 }
		: { id: meetingId, segments: [{ index: 42, uploaded: true }] };
	const seen = await loopback(`/v1/meetings/${meetingId}/${prefix}segments/42`, receipt, async () => {
		const { api, request } = setup();
		const result = prefix
			? api.uploadLiveMeetingSegment(meetingId, 42, body, signal, { background: true })
			: api.uploadMeetingSegment(meetingId, 42, body, signal, { background: true });
		await expect(result).resolves.toEqual(receipt);
		expect(request).not.toHaveBeenCalled();
	});
	for (const r of seen) {
		expect(r.cookie).toBeUndefined();
		expect(r.key).toBeUndefined();
		expect(r.contentType).toBe("audio/wav");
		expect(r.body.equals(bytes)).toBe(true);
	}
});

test("only explicit primary WAV segments with an exact route may reach the native relay", async () => {
	const body = new Blob(["RIFF"], { type: "audio/wav" });
	const signal = new AbortController().signal;
	const { api, client, request } = setup(...Array.from({ length: 4 }, () => Response.json({})));
	await api.uploadLiveMeetingSegment(meetingId, 0, body, signal);
	await api.uploadLiveMeetingSegment(meetingId, 0, body, signal, { sourceId: "backup" });
	await api.uploadMeetingSegment(meetingId, 0, body, signal);
	await client.request("/v1/attachments", { raw: { bytes: new FormData() }, idempotencyKey: "nonce" });
	expect(request).toHaveBeenCalledTimes(4);
	const url = `${PRODUCTION_API_ORIGIN}/v1/meetings/${meetingId}/live/segments/0`;
	const relay = (target: string, bytes = body, type = "audio/wav") =>
		mobileBackgroundTasks.relay({ url: target, body: bytes, headers: { "content-type": type }, signal });
	for (const invalid of [
		`${url}?source=backup`,
		`${url}#`,
		`${url}0000`,
		url.replace("/live/", "/live/../"),
		url.replace(meetingId, meetingId.toLowerCase()),
		url.replace("mtg_0", "mtg_I"),
		url.replace("https:", "http:"),
		url.replace("/v1/", ":443/v1/"),
		`${PRODUCTION_API_ORIGIN}/v1/attachments`,
	])
		await expect(relay(invalid)).resolves.toBeUndefined();
	await relay(url, new Blob([Buffer.alloc(4 * 1024 * 1024 + 1)], { type: "audio/wav" }));
	await relay(url, new Blob([], { type: "audio/wav" }));
	await relay(url, new Blob(["a"], { type: "audio/mp3" }));
	await relay(url, body, "audio/mp3");
	expect(invoke).not.toHaveBeenCalled();
});

test("a stalled audio task releases its slot on timeout without retrying or cancelling another upload", async () => {
	const { api, request } = setup();
	const body = new Blob(["RIFF"], { type: "audio/wav" });
	const timeout = new AbortController();
	invoke.mockImplementation(async (command, { request }) => {
		if (command.endsWith("|run")) {
			if (request.relay.url.endsWith("/0")) return new Promise(() => {});
			return { status: "ok", code: 200, body: '{"nextSegmentIndex":2}' };
		}
		return { status: "ok" };
	});
	const stalled = api.uploadLiveMeetingSegment(meetingId, 0, body, timeout.signal, { background: true });
	const other = api.uploadLiveMeetingSegment(meetingId, 1, body, new AbortController().signal, { background: true });
	await expect(other).resolves.toEqual({ nextSegmentIndex: 2 });
	await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(4));
	timeout.abort(new DOMException("expired", "TimeoutError"));
	await expect(stalled).rejects.toThrow();
	const task = invoke.mock.calls.find(
		([command, args]) => command.endsWith("|run") && args.request.relay.url.endsWith("/0"),
	);
	expect(invoke.mock.calls.filter(([command]) => command.endsWith("|cancel"))).toEqual([
		["plugin:background-tasks|cancel", { request: { id: task?.[1].request.id } }],
	]);
	expect(request).not.toHaveBeenCalled();
});

test.each([true, false])(
	"legacy notes only process the server's missing segment on a matching receipt (%s)",
	async (uploaded) => {
		const bytes = new Uint8Array(128044);
		bytes.set(pcm16WavHeader(bytes.length - 44));
		const segments = [0, 1].map((index) => ({ index, byteLength: bytes.length, durationMs: 4000 }));
		const recording = {
			id: "recording",
			ownerId: "person",
			conversationId: "conversation",
			title: "meeting",
			state: "ended" as const,
			startedAt: 1,
			endedAt: 8001,
			durationMs: 8000,
			savedDurationMs: 8000,
			sampleRate: 16000,
			channels: 1,
			segments,
			error: null,
		};
		const { api, request } = setup(
			Response.json({
				id: meetingId,
				status: "uploading",
				segments: segments.map((s) => ({ ...s, uploaded: s.index === 0 })),
			}),
			Response.json({ id: meetingId, status: "processing" }),
		);
		const read = vi.fn(async () => bytes);
		invoke.mockImplementation(async (command, { request }) => {
			if (command.endsWith("|run")) {
				if (!request.relay.url.endsWith(`/${meetingId}/segments/1`)) throw new Error("wrong segment");
				return { status: "ok", code: 200, body: JSON.stringify({ id: meetingId, segments: [{ index: 1, uploaded }] }) };
			}
			return { status: "ok" };
		});
		const result = uploadMeetingAudio(
			api,
			recording,
			recording.conversationId,
			read,
			() => {},
			new AbortController().signal,
		);
		if (uploaded) await expect(result).resolves.toMatchObject({ status: "processing" });
		else await expect(result).rejects.toThrow("unacknowledged_meeting_segment");
		expect(read.mock.calls).toEqual([["recording", 1]]);
		expect(request).toHaveBeenCalledTimes(uploaded ? 2 : 1);
	},
);

test("the primary photo relay preserves JPEG bytes and the sole elapsedMs query through refresh", async () => {
	const bytes = Buffer.alloc(8 * 1024 * 1024, 0xb2);
	bytes.set([0xff, 0xd8]);
	bytes.set([0xff, 0xd9], bytes.length - 2);
	const image = new Blob([bytes], { type: "image/jpeg" });
	const signal = new AbortController().signal;
	const path = `/v1/meetings/${meetingId}/live/photos/shot_1-x?elapsedMs=123`;
	const { api, request } = setup(Response.json({}), Response.json({}));
	await api.uploadMeetingLivePhoto(meetingId, "shot_1-x", 123, image, signal, "source");
	await api.uploadMeetingLivePhoto(meetingId, "shot_1-x", 123, image, signal);
	const url = `${PRODUCTION_API_ORIGIN}${path}`;
	const relay = (url: string, body = image) =>
		mobileBackgroundTasks.relay({ url, body, headers: { "content-type": "image/jpeg" }, signal });
	for (const invalid of [
		`${url}&source=other`,
		`${url}&elapsedMs=1`,
		`${url}#`,
		url.replace("shot_1-x", "x".repeat(129)),
		url.replace("shot_1-x", "%2F"),
		url.replace("?elapsedMs=123", ""),
		url.replace("123", "123456789"),
		url.replace("123", "1.2"),
		url.replace("elapsedMs", "elapsed%4Ds"),
	])
		await relay(invalid);
	await relay(url, new Blob([image, "x"], { type: "image/jpeg" }));
	await relay(url, new Blob(["x"], { type: "image/png" }));
	expect(invoke).not.toHaveBeenCalled();
	const seen = await loopback(
		path,
		{ ok: true },
		async () => {
			await expect(
				api.uploadMeetingLivePhoto(meetingId, "shot_1-x", 123, image, signal, { background: true }),
			).resolves.toEqual({ ok: true });
		},
		4,
	);
	expect(request).toHaveBeenCalledTimes(2);
	for (const r of seen) {
		expect(r.body.equals(bytes)).toBe(true);
		expect(r.cookie).toBeUndefined();
		expect(r.contentType).toBe("image/jpeg");
	}
});
