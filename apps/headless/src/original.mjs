import { lstat } from "node:fs/promises";
import path from "node:path";
import { apiRequest } from "./config.mjs";
import { readRegular, sameFile } from "./regular-file.mjs";

// Ordinary attachments follow packages/api-client/src/quota.ts, independently of preview limits.
const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

export async function uploadOriginal(serverUrl, command, checkedToken, signal) {
	const snapshot = await readRegular(command.path, ATTACHMENT_MAX_BYTES, signal);
	if (!snapshot.ok) return snapshot;
	if (!snapshot.bytes.length) return { ok: false, error: "unsupported_file" };
	const body = new FormData();
	body.set("file", new Blob([snapshot.bytes], { type: "application/octet-stream" }), path.basename(command.path));
	const token = await checkedToken();
	if (!token) return { ok: false, error: "permission_denied" };
	if (!sameFile(snapshot.stat, await lstat(command.path))) return { ok: false, error: "conflict" };
	signal.throwIfAborted();
	const endpoint = `/v1/connector-commands/${encodeURIComponent(command.id)}/attachment`;
	const attachment = await apiRequest(serverUrl, endpoint, { method: "POST", token, body, signal });
	if (
		typeof attachment?.id !== "string" ||
		!/^att_[0-9A-HJKMNP-TV-Z]{26}$/u.test(attachment.id) ||
		!["audio", "image", "file"].includes(attachment.kind) ||
		!validField(attachment.name, 1024) ||
		!validField(attachment.mimeType, 128) ||
		attachment.size !== snapshot.bytes.length
	)
		return { ok: false, error: "operation_failed" };
	return { ok: true, result: { kind: "asset_original", attachment } };
}

function validField(value, limit) {
	return typeof value === "string" && value.length > 0 && !value.includes("\0") && Buffer.byteLength(value) <= limit;
}
