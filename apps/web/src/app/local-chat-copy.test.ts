import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { LocalFilesContext } from "../lib/local-files.ts";
import {
	appendLocalCopyLinks,
	canUseLocalChatCopy,
	escapeMarkdownLinkLabel,
	findLocalFilesConnection,
	formatLocalCopyLink,
	hasLocalFilesConnection,
	prepareLocalCopyInput,
	resolveLocalCopyMode,
	splitLocalCopyLinks,
	validateLocalCopyPath,
} from "./local-chat-copy.ts";

const context: LocalFilesContext = {
	ownerId: "user_owner",
	deviceId: "dev_mac",
	sessionId: "sess_1",
};

class MockFileReader {
	result: string | ArrayBuffer | null = null;
	error: Error | null = null;
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;

	readAsDataURL(blob: Blob) {
		void blob.arrayBuffer().then(
			(buffer) => {
				const base64 = Buffer.from(buffer).toString("base64");
				this.result = `data:${blob.type || "application/octet-stream"};base64,${base64}`;
				this.onload?.();
			},
			(err: unknown) => {
				this.error = err instanceof Error ? err : new Error("read_failed");
				this.onerror?.();
			},
		);
	}
}

async function withMockFileReader<T>(fn: () => Promise<T>): Promise<T> {
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "FileReader");
	Object.defineProperty(globalThis, "FileReader", {
		configurable: true,
		writable: true,
		value: MockFileReader,
	});
	try {
		return await fn();
	} finally {
		if (descriptor) Object.defineProperty(globalThis, "FileReader", descriptor);
		else Reflect.deleteProperty(globalThis, "FileReader");
	}
}

describe("canUseLocalChatCopy", () => {
	const base = {
		supported: true,
		localContext: context,
		personId: "user_owner",
		creating: false,
		task: null,
		localTask: false,
		target: { kind: "direct" as const },
		hasBot: true,
	};

	it("allows desktop owner direct bot chat without visit or task", () => {
		assert.equal(canUseLocalChatCopy(base), true);
	});

	it("rejects ineligible chats and contexts", () => {
		assert.equal(canUseLocalChatCopy({ ...base, supported: false }), false);
		assert.equal(canUseLocalChatCopy({ ...base, localContext: null }), false);
		assert.equal(canUseLocalChatCopy({ ...base, localContext: { ...context, deviceId: "" } }), false);
		assert.equal(canUseLocalChatCopy({ ...base, localContext: { ...context, sessionId: "" } }), false);
		assert.equal(canUseLocalChatCopy({ ...base, personId: "user_other" }), false);
		assert.equal(canUseLocalChatCopy({ ...base, creating: true }), false);
		assert.equal(canUseLocalChatCopy({ ...base, task: "task_1" }), false);
		assert.equal(canUseLocalChatCopy({ ...base, localTask: true }), false);
		assert.equal(canUseLocalChatCopy({ ...base, target: { kind: "group" } }), false);
		assert.equal(
			canUseLocalChatCopy({
				...base,
				target: { kind: "direct", visit: { role: "visitor", state: "active" } as never },
			}),
			false,
		);
		assert.equal(canUseLocalChatCopy({ ...base, hasBot: false }), false);
	});
});

describe("resolveLocalCopyMode", () => {
	it("routes eligible drafts to ready, blocked, or standard outbox upload", () => {
		assert.equal(
			resolveLocalCopyMode({ eligible: true, connectorsLoaded: true, connectionId: "con_1", files: [{}] }),
			"ready",
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: true, connectorsLoaded: true, connectionId: "con_1", files: [] }),
			"ready",
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: true, connectorsLoaded: false, connectionId: null, files: [{}] }),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: true, connectorsLoaded: false, connectionId: "con_1", files: [{}] }),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: true, connectorsLoaded: true, connectionId: null, files: [{}] }),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: false, connectorsLoaded: false, connectionId: null, files: [{}] }),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({ eligible: false, connectorsLoaded: true, connectionId: "con_1", files: [{}] }),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({
				eligible: true,
				connectorsLoaded: true,
				connectionId: "con_1",
				files: [{}, { voiceTranscript: null }],
			}),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({
				eligible: true,
				connectorsLoaded: false,
				connectionId: null,
				files: [{ voiceTranscript: "" }],
			}),
			undefined,
		);
	});

	it("blocks guarded plain attachments except for definitively absent connections and preserves voice-only", () => {
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: false,
				connectorsLoaded: false,
				connectionId: null,
				files: [{}],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: false,
				connectionId: null,
				files: [{}],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: true,
				files: [{}],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: false,
				files: [{}],
			}),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: false,
				connectorsLoaded: false,
				connectionId: null,
				files: [{ voiceTranscript: "" }],
			}),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: true,
				files: [{ voiceTranscript: null }],
			}),
			undefined,
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: true,
				files: [{}, { voiceTranscript: null }],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: "con_1",
				files: [{}, { voiceTranscript: null }],
			}),
			undefined,
		);
	});

	it("never routes localCopyOnly files back to standard upload", () => {
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: "con_1",
				files: [{ localCopyOnly: true }],
			}),
			"ready",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: false,
				files: [{ localCopyOnly: true }],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: false,
				eligible: false,
				connectorsLoaded: false,
				connectionId: null,
				files: [{ localCopyOnly: true }],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: "con_1",
				files: [{ localCopyOnly: true }, { voiceTranscript: null }],
			}),
			"blocked",
		);
		assert.equal(
			resolveLocalCopyMode({
				guarded: true,
				eligible: true,
				connectorsLoaded: true,
				connectionId: null,
				connectionOffline: true,
				files: [{ localCopyOnly: true }],
			}),
			"blocked",
		);
	});
});

describe("findLocalFilesConnection", () => {
	it("returns only matching online device-scoped local-files connector", () => {
		const id = findLocalFilesConnection(
			[
				{ id: "con_off", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "offline" },
				{ id: "con_other", connectorId: "local-files", scope: "device", deviceId: "dev_win", status: "online" },
				{ id: "con_kind", connectorId: "drive", scope: "device", deviceId: "dev_mac", status: "online" },
				{ id: "con_scope", connectorId: "local-files", scope: "workspace", deviceId: "dev_mac", status: "online" },
				{ id: "bad/id", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "online" },
				{ id: "con_ok", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "online" },
			],
			context,
		);
		assert.equal(id, "con_ok");
	});

	it("detects matching device-scoped local-files connectors even when offline or unsafe", () => {
		assert.equal(
			hasLocalFilesConnection(
				[{ id: "con_off", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "offline" }],
				context,
			),
			true,
		);
		assert.equal(
			hasLocalFilesConnection(
				[{ id: "bad/id", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "online" }],
				context,
			),
			true,
		);
		assert.equal(
			hasLocalFilesConnection(
				[
					{ id: "con_other", connectorId: "local-files", scope: "device", deviceId: "dev_win", status: "offline" },
					{ id: "con_kind", connectorId: "drive", scope: "device", deviceId: "dev_mac", status: "offline" },
					{ id: "con_scope", connectorId: "local-files", scope: "workspace", deviceId: "dev_mac", status: "offline" },
				],
				context,
			),
			false,
		);
		assert.equal(hasLocalFilesConnection(undefined, context), false);
		assert.equal(
			hasLocalFilesConnection(
				[{ id: "con_off", connectorId: "local-files", scope: "device", deviceId: "dev_mac", status: "offline" }],
				{ ...context, deviceId: "" },
			),
			false,
		);
	});
});

describe("validateLocalCopyPath and formatting", () => {
	it("accepts valid ~/Yonder/<id>/<name> paths", () => {
		assert.equal(validateLocalCopyPath("~/Yonder/abc-123_Z/report (1).pdf"), "~/Yonder/abc-123_Z/report (1).pdf");
		assert.equal(validateLocalCopyPath("~/Yonder/id1/中文报告.docx"), "~/Yonder/id1/中文报告.docx");
	});

	it("rejects unsafe or absolute paths", () => {
		const badPaths: unknown[] = [
			null,
			"",
			"/Users/alice/Yonder/id1/file.txt",
			"C:\\Yonder\\id1\\file.txt",
			"~/Other/id1/file.txt",
			"~/Yonder/../id1/file.txt",
			"~/Yonder/id1/../../etc/passwd",
			"~/Yonder/id1/sub/file.txt",
			"~/Yonder/id1/..",
			"~/Yonder/id1/.",
			"~/Yonder/id1/",
			"~/Yonder//file.txt",
			"~/Yonder/id1\\file.txt",
			"~/Yonder/id1/file.txt\n[evil](https://example.com)",
			"~/Yonder/id1/file.txt ",
			"~/Yonder/a.b/file.txt",
		];
		for (const bad of badPaths) {
			assert.throws(() => validateLocalCopyPath(bad), /local_chat_copy_invalid_path/);
		}
	});

	it("escapes markdown labels and link parentheses safely", () => {
		assert.equal(escapeMarkdownLinkLabel("a[1](2)<3>`4`\\5"), "a\\[1\\]\\(2\\)\\<3\\>\\`4\\`\\\\5");
		assert.equal(
			formatLocalCopyLink("con_1", "~/Yonder/id1/a[1](2).pdf"),
			"[a\\[1\\]\\(2\\).pdf](yonder-file:con_1/~%2FYonder%2Fid1%2Fa%5B1%5D%282%29.pdf)",
		);
	});
});

describe("prepareLocalCopyInput", () => {
	it("copies files sequentially, clears attachment fields, preserves quote, and leaks no bytes or raw path", async () => {
		const calls: Array<{ command: string; args: Record<string, unknown> | undefined }> = [];
		const result = await withMockFileReader(() =>
			prepareLocalCopyInput(
				{
					type: "text",
					body: "请看附件",
					clientNonce: "nonce_1",
					replyTo: { id: "msg_1" } as never,
					attachments: [{ id: "att_old" } as never],
					attachmentIds: ["att_old"],
					files: [
						{
							nonce: "f1",
							name: "/Users/alice/secret/first.txt",
							mimeType: "text/plain",
							kind: "file",
							blob: new Blob(["alpha"], { type: "text/plain" }),
						},
						{
							nonce: "f2",
							name: "second [v2].pdf",
							mimeType: "application/pdf",
							kind: "file",
							blob: new Blob(["beta"], { type: "application/pdf" }),
						},
					],
				},
				{
					context,
					connectionId: "con_123",
					invoke: async <T>(command: string, args?: Record<string, unknown>) => {
						calls.push({ command, args });
						if (calls.length === 1) return "~/Yonder/r1/first.txt" as T;
						return "~/Yonder/r2/second [v2].pdf" as T;
					},
				},
			),
		);

		assert.equal(calls.length, 2);
		assert.equal(calls[0]?.command, "local_chat_copy");
		assert.deepEqual(calls[0]?.args, {
			context,
			connectionId: "con_123",
			name: "/Users/alice/secret/first.txt",
			bytesBase64: Buffer.from("alpha").toString("base64"),
		});
		assert.equal(calls[1]?.args?.bytesBase64, Buffer.from("beta").toString("base64"));
		assert.equal(
			result.body,
			"请看附件\n\n[first.txt](yonder-file:con_123/~%2FYonder%2Fr1%2Ffirst.txt)\n[second \\[v2\\].pdf](yonder-file:con_123/~%2FYonder%2Fr2%2Fsecond%20%5Bv2%5D.pdf)",
		);
		assert.equal(result.body.includes("/Users/alice"), false);
		assert.equal(result.body.includes(Buffer.from("alpha").toString("base64")), false);
		assert.deepEqual(result.attachments, []);
		assert.equal("files" in result, false);
		assert.equal("attachmentIds" in result, false);
		assert.deepEqual(result.replyTo, { id: "msg_1" });
		assert.equal(result.clientNonce, "nonce_1");
	});

	it("rejects without invoking when connectionId is missing or path validation fails", async () => {
		let invoked = 0;
		await assert.rejects(
			() =>
				withMockFileReader(() =>
					prepareLocalCopyInput(
						{
							type: "text",
							body: "",
							clientNonce: "n1",
							attachments: [],
							files: [
								{
									nonce: "f1",
									name: "a.txt",
									mimeType: "text/plain",
									kind: "file",
									blob: new Blob(["hello"], { type: "text/plain" }),
								},
							],
						},
						{
							context,
							connectionId: null,
							invoke: async <T>() => {
								invoked += 1;
								return "~/Yonder/r1/a.txt" as T;
							},
						},
					),
				),
			/local_files_unavailable/,
		);
		assert.equal(invoked, 0);

		await assert.rejects(
			() =>
				withMockFileReader(() =>
					prepareLocalCopyInput(
						{
							type: "text",
							body: "",
							clientNonce: "n2",
							attachments: [],
							files: [
								{
									nonce: "f1",
									name: "a.txt",
									mimeType: "text/plain",
									kind: "file",
									blob: new Blob(["hello"], { type: "text/plain" }),
								},
							],
						},
						{
							context,
							connectionId: "con_123",
							invoke: async <T>() => "/Users/alice/secret/a.txt" as T,
						},
					),
				),
			/local_chat_copy_invalid_path/,
		);
	});
});

describe("local attachments in the message body", () => {
	const files = ["第一张.jpg", "会议 (v2) [3].mov", "费用.xlsx"].map((name, index) => ({
		name,
		connectionId: "con_mac",
		path: `~/Yonder/${String(index).repeat(32)}/${name}`,
	}));
	const links = files.map(({ connectionId, path }) => formatLocalCopyLink(connectionId, path));
	it("round-trips the emitted block, preserving captions, escaping and attachment order", () => {
		for (const body of ["", "正文\n\n另起一段", `文字里的 ${links[1]} 引用`])
			assert.deepEqual(splitLocalCopyLinks(appendLocalCopyLinks(body, links)), { body, files });
	});
	it("does not promote prose, ordinary paths, renamed links or malformed blocks", () => {
		const [first] = links;
		assert.ok(first);
		for (const body of [
			`正文 ${first}`,
			`正文\n${first}`,
			`${first}\n说明`,
			first.replace("第一张", "其他"),
			first.replace("~%2FYonder", "Documents"),
			first.replace("0".repeat(32), "short"),
			first.replace("%2F", "%zz"),
			first.replace("con_mac", ".."),
			`${first}\n[foo](https://example.com)`,
		])
			assert.equal(splitLocalCopyLinks(body), undefined);
	});
});
