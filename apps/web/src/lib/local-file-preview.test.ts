import { createHash } from "node:crypto";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import type { ConnectorInstance } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";

const { invokeLocalFiles } = vi.hoisted(() => ({ invokeLocalFiles: vi.fn() }));
vi.mock("./local-files.ts", () => ({ invokeLocalFiles }));

import { executeLocalFilePreview, parseTextPage, prepareLocalFilePreview } from "./local-file-preview.ts";

import { runConnectorCommand } from "./local-files-executors.ts";

const context = { ownerId: "mem_test", deviceId: "dev_test", sessionId: "ses_test" };
const command = {
	id: "cmd_test",
	connectionId: "con_test",
	deviceId: context.deviceId,
	connectorId: "local-files",
	scope: "device",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	revision: 1,
	operation: "file_preview",
	path: "~/Documents/文件.md",
	expiresAt: "2026-11-28T00:00:00.000Z",
	expiresAtMs: 1795824000000,
} as const;
const source: ConnectorInstance = {
	id: command.connectionId,
	deviceId: context.deviceId,
	connectorId: command.connectorId,
	scope: command.scope,
	capabilities: command.capabilities,
	revision: command.revision,
	name: "文件",
	deviceName: "测试 Mac",
	createdAt: "2026-11-28T00:00:00.000Z",
	currentDevice: true,
	status: "offline",
};

beforeEach(() => {
	invokeLocalFiles.mockReset();
});

function nativePacket(metadata: object, body = new Uint8Array()) {
	const header = new TextEncoder().encode(JSON.stringify(metadata));
	const packet = new Uint8Array(4 + header.length + body.length);
	new DataView(packet.buffer).setUint32(0, header.length);
	packet.set(header, 4);
	packet.set(body, 4 + header.length);
	return packet;
}

test("same-device reading initializes the existing grant and preserves every authorized local connector", async () => {
	const control: ConnectorInstance = {
		...source,
		id: "con_control",
		connectorId: "computer-control",
		capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
	};
	const remote = { ...source, id: "con_remote", deviceId: "dev_other", currentDevice: false };
	const grantList = [
		{ id: source.id, revision: 1 },
		{ id: control.id, revision: 1 },
	];
	invokeLocalFiles.mockResolvedValueOnce(undefined).mockResolvedValueOnce(grantList);
	await prepareLocalFilePreview(context, source, [source, control, remote], new AbortController().signal);
	expect(invokeLocalFiles.mock.calls).toEqual([
		["local_files_activate", { context }],
		["local_files_ready", { context, connections: grantList }],
	]);
});

test("same-device initialization rejects expired revisions and stops if the reader closes", async () => {
	await expect(
		prepareLocalFilePreview(context, source, [{ ...source, revision: 2 }], new AbortController().signal),
	).rejects.toThrow("permission_denied");
	expect(invokeLocalFiles).not.toHaveBeenCalled();
	const controller = new AbortController();
	invokeLocalFiles.mockImplementationOnce(async () => controller.abort());
	await expect(prepareLocalFilePreview(context, source, [source], controller.signal)).rejects.toThrow("aborted");
	expect(invokeLocalFiles.mock.calls).toEqual([["local_files_activate", { context }]]);
});

test.each(["fetch", "postMessage"])("the %s native IPC transport preserves the original bytes", async (transport) => {
	const original = Uint8Array.of(0, 128, 255, 10);
	const sha256 = createHash("sha256").update(original).digest("hex");
	const packet = nativePacket({ kind: "file", name: "文件.md", mimeType: "text/markdown", sha256 }, original);
	invokeLocalFiles.mockResolvedValueOnce(transport === "fetch" ? packet.buffer : Array.from(packet));
	const result = await executeLocalFilePreview(context, command);
	expect(result.kind).toBe("file");
	if (result.kind !== "file") throw new Error("Expected original file");
	expect(result.name).toBe("文件.md");
	expect(result.sha256).toBe(sha256);
	expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(original);
});

test.each(["fetch", "postMessage"])(
	"the %s transport preserves the exact UTF-8 text page and cursor",
	async (transport) => {
		const content = "\uFEFF点石\r\n始于一页";
		const pageSha256 = createHash("sha256").update(content).digest("hex");
		const sha256 = "5".repeat(64);
		const page = {
			kind: "text_page",
			name: "文件.md",
			mimeType: "text/markdown",
			sha256,
			offset: 0,
			nextOffset: Buffer.byteLength(content),
			content,
			pageSha256,
		};
		const packet = nativePacket(page);
		invokeLocalFiles.mockResolvedValueOnce(transport === "fetch" ? packet.buffer : Array.from(packet));
		await expect(executeLocalFilePreview(context, { ...command, args: { textPage: { offset: 0 } } })).resolves.toEqual(
			page,
		);

		invokeLocalFiles.mockResolvedValueOnce(nativePacket({ ...page, nextOffset: content.length }).buffer);
		await expect(executeLocalFilePreview(context, { ...command, args: { textPage: { offset: 0 } } })).rejects.toThrow(
			"read_failed",
		);

		invokeLocalFiles.mockResolvedValueOnce(
			nativePacket({ kind: "file", name: page.name, mimeType: page.mimeType, sha256 }).buffer,
		);
		await expect(
			executeLocalFilePreview(context, {
				...command,
				args: { textPage: { offset: page.nextOffset, expectedSha256: sha256 } },
			}),
		).rejects.toThrow("conflict");
	},
);

test("the fallback rejects invalid bytes and oversized packets before converting them", async () => {
	for (const payload of [
		[0, 0, 0, 1, 256],
		[0, 0, 0, 1, -1],
		[0, 0, 0, 1, 1.2],
		[0, 0, 0, 1, "0"],
	]) {
		invokeLocalFiles.mockResolvedValueOnce(payload);
		await expect(executeLocalFilePreview(context, command)).rejects.toThrow("read_failed");
	}
	invokeLocalFiles.mockResolvedValueOnce(Array(21 * 1024 * 1024));
	await expect(executeLocalFilePreview(context, command)).rejects.toThrow("too_large");
	invokeLocalFiles.mockResolvedValueOnce({ ok: false, error: "permission_denied" });
	await expect(executeLocalFilePreview(context, command)).rejects.toThrow("permission_denied");
});

test("native preview timing retains only the latest anonymous sample in development", async () => {
	const name = "yonder.file-preview.native-read";
	const result = { kind: "unchanged", sha256: "5".repeat(64) };
	const read = async () => {
		invokeLocalFiles.mockResolvedValueOnce(nativePacket(result).buffer);
		await expect(executeLocalFilePreview(context, command)).resolves.toEqual(result);
	};
	try {
		await read();
		await read();
		expect(performance.getEntriesByName(name, "measure")).toMatchObject([{ detail: null }]);
		performance.clearMeasures(name);
		vi.stubEnv("DEV", false);
		await read();
		expect(performance.getEntriesByName(name, "measure")).toHaveLength(0);
	} finally {
		vi.unstubAllEnvs();
		performance.clearMeasures(name);
	}
});

test("native and cached text pages require valid metadata and UTF-8 byte boundaries", () => {
	const page = {
		kind: "text_page",
		name: "文件.md",
		mimeType: "text/markdown",
		sha256: "1".repeat(64),
		pageSha256: "2".repeat(64),
		offset: 0,
		content: "页",
		nextOffset: 3,
	};
	const limit = 64 * 1024;
	const full = `${"a".repeat(limit - 3)}页`;
	expect(parseTextPage({ ...page, content: full, nextOffset: limit })?.bytes.byteLength).toBe(limit);
	expect(parseTextPage({ ...page, content: "", nextOffset: null })?.bytes.byteLength).toBe(0);
	for (const fields of [
		{ name: "" },
		{ mimeType: "" },
		{ sha256: "bad" },
		{ pageSha256: "bad" },
		{ offset: NaN, nextOffset: null },
		{ offset: -1, nextOffset: null },
		{ offset: Number.MAX_SAFE_INTEGER + 1, nextOffset: null },
		{ offset: Number.MAX_SAFE_INTEGER, nextOffset: Number.MAX_SAFE_INTEGER + 3 },
		{ nextOffset: 1 },
		{ nextOffset: NaN },
		{ content: "", nextOffset: 0 },
		{ content: `${full}a`, nextOffset: null },
	])
		expect(parseTextPage({ ...page, ...fields })).toBeUndefined();
});

test.each(["file_preview", "asset_original"] as const)(
	"only file_preview offers a native digest for %s",
	async (operation) => {
		const bytes = new Uint8Array(512 * 1024);
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		const attachment = {
			id: "att_test",
			name: "sample.bin",
			mimeType: "application/octet-stream",
			kind: "file",
			size: bytes.length,
		};
		invokeLocalFiles.mockResolvedValueOnce(nativePacket({ ...attachment, sha256 }, bytes).buffer);
		const request = vi.fn(async (url: string, _init: RequestInit) =>
			Response.json(
				url.endsWith("/start")
					? { kind: "direct", parts: [], partSize: bytes.length, uploadToken: "ticket" }
					: attachment,
			),
		);
		const api = createEndpoints(
			new ApiClient({
				baseUrl: "https://api.test",
				appVersion: "test",
				clientKind: "shell",
				tokens: { getAccessToken: () => null, setAccessToken: () => {} },
				fetch: request,
			}),
		);
		const result = await runConnectorCommand({
			api,
			context,
			command: { ...command, operation },
			expiresAtMs: command.expiresAtMs,
			stillAllowed: () => true,
			state: {
				mobilePhoto: false,
				cancelled: false,
				connectionId: command.connectionId,
				revision: command.revision,
				cancelNative: () => {},
			},
		});
		expect(result).toMatchObject({ ok: true, result: { attachment } });
		const base = "https://api.test/v1/connector-commands/cmd_test/attachment";
		expect(request.mock.calls.map(([url]) => url)).toEqual(
			operation === "file_preview" ? [`${base}/direct/start`, `${base}/direct/commit`] : [base],
		);
		if (operation === "file_preview")
			expect(JSON.parse(String(request.mock.calls[0]?.[1].body))).toMatchObject({ sha256 });
	},
);
