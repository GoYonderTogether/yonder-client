import type { Attachment } from "@yonder/protocol";
import { attachmentUploadTimeout, chatWrite } from "./chat-write.ts";
import { type ApiClient, ApiError, NetworkError, type RequestOptions } from "./client.ts";
import { ATTACHMENT_MAX_BYTES } from "./quota.ts";

type Part = { number: number; url: string };
type Plan = { kind: "direct"; partSize: number; parts: Part[]; uploadToken: string };
const expired = Symbol("expired");

function invalidResponse() {
	return new ApiError({ code: "upstream_unavailable", status: 502, message: "invalid upload response" });
}

// A missing connector command or a different session also returns 404.
function unsupportedEndpoint(error: unknown) {
	if (!(error instanceof ApiError) || error.details?.reason !== undefined) return false;
	if (error.code === "internal") return [404, 405, 501].includes(error.status);
	return (
		(error.status === 404 && error.code === "not_found" && error.message === "no such endpoint") ||
		(error.status === 405 && error.code === "invalid_request" && error.message === "method not allowed")
	);
}

function validate(plan: Plan, size: number) {
	if (
		plan?.kind !== "direct" ||
		!Number.isSafeInteger(plan.partSize) ||
		plan.partSize < 1 ||
		typeof plan.uploadToken !== "string" ||
		!plan.uploadToken.trim() ||
		!Array.isArray(plan.parts)
	)
		throw invalidResponse();
	const count = Math.ceil(size / plan.partSize);
	const seen = new Set<number>();
	for (const part of plan.parts) {
		if (
			!Number.isSafeInteger(part?.number) ||
			part.number < 1 ||
			part.number > count ||
			seen.has(part.number) ||
			typeof part.url !== "string"
		)
			throw invalidResponse();
		let url: URL;
		try {
			url = new URL(part.url);
		} catch {
			throw invalidResponse();
		}
		if (url.protocol !== "https:" || url.username || url.password || url.hash) throw invalidResponse();
		seen.add(part.number);
	}
}

function pause(ms: number, signal: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const abort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", abort);
			resolve();
		}, ms);
		signal.addEventListener("abort", abort, { once: true });
	});
}

async function put(url: string, body: Blob, signal: AbortSignal, checkSession: () => void) {
	for (let attempt = 0; attempt < 3; attempt++) {
		signal.throwIfAborted();
		checkSession();
		const timeout = AbortSignal.timeout(attachmentUploadTimeout(body.size));
		// Never forward API headers or propagate a fetch error that may include the signed URL.
		const response = await fetch(url, {
			method: "PUT",
			body,
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
			signal: AbortSignal.any([signal, timeout]),
		}).catch(() => undefined);
		signal.throwIfAborted();
		if (response?.ok) return;
		if (response?.status === 403) throw expired;
		if (response && response.status < 500 && ![408, 429].includes(response.status)) throw invalidResponse();
		if (attempt < 2) await pause(250 * 2 ** attempt, signal);
	}
	throw new NetworkError(undefined);
}

async function uploadParts(file: File, plan: Plan, signal: AbortSignal | undefined, checkSession: () => void) {
	const controller = new AbortController();
	const active = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
	const pending = plan.parts.values();
	async function worker() {
		for (const part of pending) {
			const start = (part.number - 1) * plan.partSize;
			await put(part.url, file.slice(start, start + plan.partSize), active, checkSession);
		}
	}
	try {
		await Promise.all([worker(), worker(), worker()]);
	} finally {
		controller.abort();
	}
}

async function chatDigest(file: File, signal: AbortSignal | undefined, checkSession: () => void) {
	const bytes = await file.arrayBuffer();
	signal?.throwIfAborted();
	checkSession();
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function uploadFile(
	client: ApiClient,
	path: string,
	file: File,
	signal: AbortSignal | undefined,
	source: ({ clientNonce: string } & Pick<RequestOptions, "retried">) | { previewSha256: string | undefined },
): Promise<Attachment> {
	const chat = "clientNonce" in source;
	const request = {
		...(signal ? { signal } : {}),
		...(chat ? { idempotencyKey: source.clientNonce } : {}),
		...(chat && source.retried ? { retried: true } : {}),
	};
	const relay = () => {
		const form = new FormData();
		form.set("file", file);
		if (chat) form.set("clientNonce", source.clientNonce);
		return chat
			? chatWrite<Attachment>(
					client,
					path,
					{ ...request, raw: { bytes: form, background: true } },
					attachmentUploadTimeout(file.size),
				)
			: client.request<Attachment>(path, { ...request, raw: { bytes: form } });
	};
	signal?.throwIfAborted();
	if (
		(!chat && (!source.previewSha256 || !/^[a-f0-9]{64}$/.test(source.previewSha256))) ||
		file.size < 512 * 1024 ||
		file.size > (chat ? ATTACHMENT_MAX_BYTES : 20 * 1024 * 1024) ||
		!globalThis.crypto?.subtle ||
		(chat && !file.arrayBuffer) ||
		!globalThis.fetch ||
		!globalThis.AbortSignal?.any ||
		!AbortSignal.timeout
	)
		return relay();
	const checkSession = client.captureSession();
	const sha256 = chat ? await chatDigest(file, signal, checkSession) : source.previewSha256;
	const nonce = chat ? { clientNonce: source.clientNonce } : {};
	const body = {
		name: file.name,
		mimeType: file.type || "application/octet-stream",
		size: file.size,
		sha256,
		...nonce,
	};
	for (let round = 0; ; round++) {
		checkSession();
		signal?.throwIfAborted();
		let plan: Plan | { kind: "relay" };
		try {
			plan = await chatWrite(client, `${path}/direct/start`, { ...request, body });
		} catch (error) {
			// JSON parse errors may quote a fragment of a signed URL.
			if (error instanceof SyntaxError) throw invalidResponse();
			if (round || !unsupportedEndpoint(error)) throw error;
			checkSession();
			signal?.throwIfAborted();
			return relay();
		}
		checkSession();
		signal?.throwIfAborted();
		if (plan?.kind === "relay") {
			if (round) throw invalidResponse();
			return relay();
		}
		try {
			validate(plan, file.size);
			// A connector read has its own foreground consent scope. Only hand off user attachments.
			if (plan.parts.length) {
				const status = chat
					? await client.uploadInBackground({
							file,
							partSize: plan.partSize,
							parts: plan.parts,
							signal: signal ?? new AbortController().signal,
						})
					: "unsupported";
				if (status === "expired") throw expired;
				if (status === "cancelled") throw new DOMException("Transfer cancelled", "AbortError");
				if (status === "unsupported") await uploadParts(file, plan, signal, checkSession);
				else if (status !== "ok") throw new NetworkError(undefined);
			}
		} catch (error) {
			if (error !== expired) throw error;
			if (round) throw invalidResponse();
			continue;
		}
		checkSession();
		signal?.throwIfAborted();
		const result = await chatWrite<Attachment>(
			client,
			`${path}/direct/commit`,
			{ ...request, body: { uploadToken: plan.uploadToken, ...nonce } },
			attachmentUploadTimeout(file.size),
		);
		checkSession();
		signal?.throwIfAborted();
		if (
			!result?.id ||
			typeof result.id !== "string" ||
			typeof result.name !== "string" ||
			typeof result.mimeType !== "string" ||
			result.size !== file.size ||
			!["file", "image", "audio"].includes(result.kind)
		)
			throw invalidResponse();
		return result;
	}
}
