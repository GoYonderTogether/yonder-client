// @vitest-environment jsdom
import type { ConnectorCommand } from "@yonder/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { runConnectorCommand } from "./local-files-executors.ts";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const attachment = { id: "att-example" };
const api = { uploadConnectorAttachment: vi.fn(), transcribeConnectorAudio: vi.fn() };
const context = { ownerId: "me", deviceId: "phone", sessionId: "session" };
const capabilities = { fileTools: false, terminal: false, desktop: false, browser: false };
const mail = { id: "message", attachmentId: "part", expectedHash: "a".repeat(64) };
const expiresAtMs = Date.now() + 15000;
afterEach(() => {
	vi.resetAllMocks();
});

function run(
	connectorId: NonNullable<ConnectorCommand["connectorId"]>,
	operation: ConnectorCommand["operation"],
	args: NonNullable<ConnectorCommand["args"]>,
	stillAllowed = () => true,
) {
	const command: ConnectorCommand = {
		id: "cmd",
		connectionId: "con",
		deviceId: "phone",
		connectorId,
		scope: "device",
		capabilities,
		revision: 2,
		operation,
		path: "",
		args,
		expiresAt: new Date(expiresAtMs).toISOString(),
	};
	return runConnectorCommand({
		api,
		context,
		command,
		state: {
			mobilePhoto: connectorId === "apple-photos",
			cancelled: false,
			connectionId: "con",
			revision: 2,
			cancelNative: vi.fn(),
		},
		expiresAtMs,
		stillAllowed,
	});
}

function resource() {
	const metadata = new TextEncoder().encode(JSON.stringify({ name: "example.txt", mimeType: "text/plain" }));
	const bytes = new Uint8Array(4 + metadata.length + 1);
	new DataView(bytes.buffer).setUint32(0, metadata.length);
	bytes.set(metadata, 4);
	bytes[bytes.length - 1] = 65;
	invoke.mockResolvedValue(bytes.buffer);
	api.uploadConnectorAttachment.mockResolvedValue(attachment);
	return bytes.buffer;
}

test("a Mail attachment retains both identities and never routes as a recording", async () => {
	resource();
	const result = await run("apple-mail", "apple_mail_attachment_read", mail);
	expect(result).toEqual({
		ok: true,
		result: { kind: "apple_mail_attachment_read", id: "message", attachmentId: "part", attachment },
	});
	expect(api.uploadConnectorAttachment).toHaveBeenCalledWith(
		"cmd",
		expect.objectContaining({ name: "example.txt", size: 1 }),
		expect.any(AbortSignal),
	);
	expect(api.transcribeConnectorAudio).not.toHaveBeenCalled();
});

test("a selected folder original carries its relative path only", async () => {
	resource();
	const path = "docs/example.txt";
	expect(await run("apple-files", "apple_files_read", { path })).toEqual({
		ok: true,
		result: { kind: "apple_files_read", path, attachment },
	});
	expect(invoke).toHaveBeenCalledWith("plugin:yonder-apple-resources|execute_attachment", {
		context,
		command: expect.objectContaining({ path: "", args: { path } }),
	});
});

test("a wrong source or incomplete identity fails before native access", async () => {
	await expect(run("apple-voice-memos", "apple_mail_attachment_read", mail)).rejects.toThrow("permission_denied");
	await expect(
		run("apple-mail", "apple_mail_attachment_read", { id: "message", attachmentId: "part" }),
	).rejects.toThrow("path_invalid");
	await expect(run("apple-files", "apple_files_read", { path: "" })).rejects.toThrow("path_invalid");
	expect(invoke).not.toHaveBeenCalled();
});

test("revocation suppresses an upload and also an already uploading reply", async () => {
	const buffer = resource();
	let active = true;
	invoke.mockImplementationOnce(() => {
		active = false;
		return buffer;
	});
	await expect(run("apple-mail", "apple_mail_attachment_read", mail, () => active)).rejects.toThrow("cancelled");
	expect(api.uploadConnectorAttachment).not.toHaveBeenCalled();
	active = true;
	api.uploadConnectorAttachment.mockImplementationOnce(() => {
		active = false;
		return attachment;
	});
	await expect(run("apple-mail", "apple_mail_attachment_read", mail, () => active)).rejects.toThrow("cancelled");
});

test("confirmed commands use the native dispatcher without modifying the receipt", async () => {
	for (const [source, kind, args] of [
		["apple-music", "apple_music_library_search", { title: "Same" }],
		["apple-music", "apple_music_library_current", {}],
		["apple-music-write", "apple_music_library_play", { action: "next", id: "123" }],
		["apple-files", "apple_files_list", { path: "" }],
		["apple-mail", "apple_mail_attachments_list", { id: mail.id, expectedHash: mail.expectedHash }],
		["apple-reminders-write", "apple_reminders_create_configured", { title: "Milk", calendar: "Home" }],
	] as const) {
		const receipt = { kind };
		invoke.mockResolvedValueOnce(receipt);
		expect(await run(source, kind, args)).toEqual({ ok: true, result: receipt });
		expect(invoke).toHaveBeenLastCalledWith("plugin:yonder-apple-resources|execute", {
			context,
			command: expect.objectContaining({ operation: kind, args }),
		});
	}
	expect(api.uploadConnectorAttachment).not.toHaveBeenCalled();
});

test("Notes, recording and transcript keep their own existing routes", async () => {
	resource();
	expect(await run("apple-notes", "apple_notes_attachment_read", mail)).toEqual({
		ok: true,
		result: { kind: "apple_notes_attachment_read", id: "message", attachmentId: "part", attachment },
	});
	expect(await run("apple-voice-memos", "apple_voice_memos_read", { id: "clip" })).toEqual({
		ok: true,
		result: { kind: "apple_voice_memos_read", id: "clip", attachment },
	});
	api.transcribeConnectorAudio.mockResolvedValue({ text: "example" });
	expect(await run("apple-voice-memos", "apple_voice_memos_transcribe", { id: "clip" })).toEqual({
		ok: true,
		result: { kind: "apple_voice_memos_transcribe", id: "clip", text: "example" },
	});
	expect(api.uploadConnectorAttachment).toHaveBeenCalledTimes(2);
	expect(api.transcribeConnectorAudio).toHaveBeenCalledTimes(1);
});
