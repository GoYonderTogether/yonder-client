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

function supportedRelay(url: string) {
	if (url === `${PRODUCTION_API_ORIGIN}/v1/attachments` || url === `${LEGACY_API_ORIGIN}/v1/attachments`) return true;
	const configured = import.meta.env.VITE_API_BASE?.trim();
	if (!configured) return false;
	const origin = new URL(configured);
	return (
		origin.protocol === "https:" &&
		!origin.username &&
		!origin.password &&
		!origin.search &&
		!origin.hash &&
		origin.pathname === "/" &&
		url === `${origin.origin}/v1/attachments`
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
	signal.addEventListener("abort", cancel, { once: true });
	try {
		const numbers = relay ? Array.from({ length: relay.count }, (_, i) => i + 1) : parts.map((part) => part.number);
		for (const number of numbers) {
			signal.throwIfAborted();
			const start = (number - 1) * partSize;
			const data = await stageData(file.slice(start, start + partSize));
			signal.throwIfAborted();
			const { status } = await invoke<Receipt>("plugin:background-tasks|stage", { request: { id, number, data } });
			if (status !== "ok") return { status: status === "cancelled" ? status : "unsupported" };
		}
		signal.throwIfAborted();
		submitted = true;
		const receipt = await invoke<Receipt>("plugin:background-tasks|run", {
			request: { id, parts, ...(relay ? { relay } : {}), chinese: document.documentElement.lang.startsWith("zh") },
		});
		success = receipt.status === "ok";
		return receipt;
	} catch {
		signal.throwIfAborted();
		// Staging never starts a request. An ambiguous submission must not replay over fetch.
		return { status: submitted ? "failed" : "unsupported" };
	} finally {
		signal.removeEventListener("abort", cancel);
		if (!success) cancel();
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
		if (!supportedRelay(url)) return;
		// Serialize the exact same FormData and boundary as fetch, without credentials in the staged body.
		let blob: Blob;
		let contentType: string | null;
		try {
			const request = new Request(url, { method: "POST", body });
			contentType = request.headers.get("content-type");
			blob = await request.blob();
		} catch {
			return;
		}
		if (!contentType || !blob.size || blob.size > 51 * 1024 * 1024) return;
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
