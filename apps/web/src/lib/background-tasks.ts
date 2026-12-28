import type { BackgroundTasks } from "@yonder/api-client";
import { LEGACY_API_ORIGIN, PRODUCTION_API_ORIGIN } from "./config.ts";

type Receipt = { status: Awaited<ReturnType<BackgroundTasks["upload"]>>; code?: number; body?: string };
type Part = { number: number; url: string };
type Relay = { url: string; headers: Record<string, string>; count: number };
const maxPart = 2 * 1024 * 1024;

function stageData(part: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = reader.onabort = () => reject(new Error("background_upload_read_failed"));
		reader.onload = () => {
			const data = String(reader.result).split(",")[1];
			if (data) resolve(data);
			else reject(new Error("background_upload_read_failed"));
		};
		reader.readAsDataURL(part);
	});
}

function supportedDestination(url: string) {
	return (
		/^https:\/\/(?:[a-z0-9-]+\.oss(?:-[a-z0-9-]+)?\.aliyuncs\.com|media\.yonder\.zethai\.cn)\//i.test(url) &&
		!/[\s\\#]/.test(url)
	);
}

function supportedRelay(url: string, body: Blob | FormData) {
	// Compare the original string so URL normalization can't turn a different request into an allowed path.
	let origin: string;
	try {
		origin = new URL(url).origin;
	} catch {
		return false;
	}
	const configured = import.meta.env.VITE_API_BASE?.trim().replace(/\/$/, "");
	if (
		!url.startsWith(`${origin}/`) ||
		!origin.startsWith("https://") ||
		(origin !== PRODUCTION_API_ORIGIN && origin !== LEGACY_API_ORIGIN && origin !== configured)
	)
		return false;
	const path = url.slice(origin.length);
	if (body instanceof FormData) return path === "/v1/attachments";
	if (!body.size) return false;
	if (body.type === "audio/wav")
		return (
			body.size <= 4 * 1024 * 1024 &&
			/^\/v1\/meetings\/mtg_[0-9A-HJKMNP-TV-Z]{26}\/(?:live\/)?segments\/[0-9]{1,4}$/.test(path)
		);
	return (
		body.type === "image/jpeg" &&
		body.size <= 8 * 1024 * 1024 &&
		/^\/v1\/meetings\/mtg_[0-9A-HJKMNP-TV-Z]{26}\/live\/photos\/[-a-zA-Z0-9_]{1,128}\?elapsedMs=[0-9]{1,8}$/.test(path)
	);
}

async function transfer(
	file: Blob,
	partSize: number,
	parts: Part[],
	signal: AbortSignal,
	relay?: Relay,
): Promise<Receipt> {
	const { invoke } = await import("@tauri-apps/api/core");
	const id = crypto.randomUUID();
	const cancel = () => {
		void invoke("plugin:background-tasks|cancel", { request: { id } }).catch(() => {});
	};
	let submitted = false;
	let success = false;
	// A lost native reply must not keep the outbox or the recording backlog occupied after cancellation.
	let abort!: () => void;
	const cancelled = new Promise<Receipt>((resolve) => {
		abort = () => {
			cancel();
			resolve({ status: "cancelled" });
		};
	});
	signal.addEventListener("abort", abort, { once: true });
	try {
		const numbers = relay ? Array.from({ length: relay.count }, (_, i) => i + 1) : parts.map((part) => part.number);
		for (const number of numbers) {
			signal.throwIfAborted();
			const start = (number - 1) * partSize;
			const data = await stageData(file.slice(start, start + partSize));
			signal.throwIfAborted();
			const { status } = await Promise.race([
				invoke<Receipt>("plugin:background-tasks|stage", { request: { id, number, data } }),
				cancelled,
			]);
			if (status !== "ok") return { status: status === "cancelled" ? status : "unsupported" };
		}
		signal.throwIfAborted();
		submitted = true;
		const receipt = await Promise.race([
			invoke<Receipt>("plugin:background-tasks|run", {
				request: { id, parts, ...(relay ? { relay } : {}), chinese: document.documentElement.lang.startsWith("zh") },
			}),
			cancelled,
		]);
		signal.throwIfAborted();
		success = receipt.status === "ok";
		return receipt;
	} catch {
		signal.throwIfAborted();
		// Staging never starts a request. An ambiguous submission must not replay over fetch.
		return { status: submitted ? "failed" : "unsupported" };
	} finally {
		signal.removeEventListener("abort", abort);
		if (!success && !signal.aborted) cancel();
	}
}

export const mobileBackgroundTasks: BackgroundTasks = {
	async upload({ file, parts, partSize, signal }) {
		if (!parts.length) return "ok";
		if (
			partSize > maxPart ||
			parts.length > 512 ||
			parts.some((part) => part.number > 512 || !supportedDestination(part.url))
		)
			return "unsupported";
		return (
			await transfer(
				file,
				partSize,
				parts.map(({ number, url }) => ({ number, url })),
				signal,
			)
		).status;
	},
	async relay({ url, headers, body, signal }) {
		if (!supportedRelay(url, body)) return;
		let blob: Blob;
		let contentType: string | null;
		if (body instanceof Blob) {
			if (headers["content-type"] !== body.type) return;
			blob = body;
			contentType = body.type;
		} else {
			if (!headers["idempotency-key"]) return;
			// Serialize the exact same FormData and boundary as fetch, without credentials in the staged body.
			try {
				const request = new Request(url, { method: "POST", body });
				contentType = request.headers.get("content-type");
				blob = await request.blob();
			} catch {
				return;
			}
			if (!contentType || !blob.size || blob.size > 51 * 1024 * 1024) return;
		}
		const receipt = await transfer(blob, maxPart, [], signal, {
			url,
			headers: { ...headers, "content-type": contentType },
			count: Math.ceil(blob.size / maxPart),
		});
		if (receipt.status === "unsupported") return;
		if (receipt.status === "cancelled") throw new DOMException("Transfer cancelled", "AbortError");
		if (receipt.status !== "ok" || !receipt.code || typeof receipt.body !== "string")
			throw new Error("background_upload_failed");
		return new Response(receipt.body, { status: receipt.code });
	},
};
