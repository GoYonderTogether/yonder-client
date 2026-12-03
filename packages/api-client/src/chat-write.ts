import { type ApiClient, NetworkError, type RequestOptions } from "./client.ts";

const MESSAGE_WRITE_TIMEOUT_MS = 30_000;

/** Allow one minute of overhead and roughly 0.75 Mbit/s for the file itself. */
export function attachmentUploadTimeout(bytes: number): number {
	return 60_000 + Math.ceil(bytes / 96);
}

/** Chat writes have nonces, so a missing response can be retried even if the server committed it. */
export async function chatWrite<T>(
	client: ApiClient,
	path: string,
	options: RequestOptions,
	timeoutMs = MESSAGE_WRITE_TIMEOUT_MS,
): Promise<T> {
	const { signal, ...request } = options;
	signal?.throwIfAborted();
	const controller = new AbortController();
	let cleanup: (() => void) | undefined;
	const interrupted = new Promise<never>((_, reject) => {
		const abort = () => {
			reject(signal?.reason);
			controller.abort(signal?.reason);
		};
		const timer = setTimeout(() => {
			const cause = new DOMException("Chat request timed out", "TimeoutError");
			reject(new NetworkError(cause));
			controller.abort(cause);
		}, timeoutMs);
		signal?.addEventListener("abort", abort, { once: true });
		cleanup = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", abort);
		};
	});
	try {
		return await Promise.race([client.request<T>(path, { ...request, signal: controller.signal }), interrupted]);
	} finally {
		cleanup?.();
	}
}
