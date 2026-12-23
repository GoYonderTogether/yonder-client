import Taro from "@tarojs/taro";
import type { ApiClient } from "@yonder/api-client";
import { uploadCancellation } from "../pages/chat/upload-cancel";

const endpoint = "/v1/product-events";
type Run = {
	client: Pick<ApiClient, "request" | "accessToken">;
	cancel: ReturnType<typeof uploadCancellation>;
	session?: string;
	epoch?: string;
	token: string;
	seq: number;
};
const actions = ["login", "device_grant", "photo_choose", "photo_retry", "message_queue", "message_ack"] as const;
const results = ["success", "failed", "cancelled", "started"] as const;
type Action = (typeof actions)[number];
type Result = (typeof results)[number];
let current: Run | undefined;
let network: "offline" | "weak" | "normal" | "unknown" = "unknown";

export function productNetwork(type: string) {
	network =
		type === "none"
			? "offline"
			: ["2g", "3g"].includes(type)
				? "weak"
				: ["wifi", "4g", "5g", "ethernet"].includes(type)
					? "normal"
					: "unknown";
}

export function endProductSession() {
	const previous = current;
	current = undefined;
	previous?.cancel.abort();
}

async function sessionBytes() {
	const manager = Taro.getUserCryptoManager?.();
	if (manager?.getRandomValues)
		return new Promise<ArrayBuffer>((resolve, reject) => {
			manager.getRandomValues({ length: 16, success: ({ randomValues }) => resolve(randomValues), fail: reject });
		});
	return (await Taro.getRandomValues({ length: 16 })).randomValues;
}

export async function startProductSession(client: Run["client"], login: boolean) {
	endProductSession();
	if (!client.accessToken || (!Taro.getRandomValues && !Taro.getUserCryptoManager)) return;
	const run: Run = { token: client.accessToken, client, cancel: uploadCancellation(), seq: 0 };
	current = run;
	try {
		const consent = await client.request<{ enabled: boolean; epoch?: unknown }>(`${endpoint}/consent`, {
			signal: run.cancel.signal,
			retried: true,
		});
		const epoch = consent?.epoch;
		if (
			current !== run ||
			client.accessToken !== run.token ||
			consent?.enabled !== true ||
			typeof epoch !== "string" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(epoch)
		)
			return;
		const randomValues = await sessionBytes();
		if (current !== run || client.accessToken !== run.token || randomValues.byteLength !== 16) return;
		run.epoch = epoch;
		const bytes = new Uint8Array(randomValues);
		bytes[6] = (bytes[6] & 15) | 64;
		bytes[8] = (bytes[8] & 63) | 128;
		const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
		run.session = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
		if (login) productEvent("login", "success");
	} catch {
		if (current === run) endProductSession();
	}
}

export function productEvent(action: Action, result: Result) {
	const run = current;
	if (!run?.session || !run.epoch || !actions.includes(action) || !results.includes(result)) return;
	if (run.token !== run.client.accessToken) {
		endProductSession();
		return;
	}
	const body = {
		epoch: run.epoch,
		session: run.session,
		seq: ++run.seq,
		device: "miniprogram",
		network,
		action,
		result,
	};
	void run.client
		.request(endpoint, { method: "POST", body, signal: run.cancel.signal, retried: true })
		.catch((error: unknown) => {
			const status = (error as { status?: number } | null)?.status;
			if (current === run && (status === 401 || status === 403)) endProductSession();
		});
}

// The action and its completion must both belong to the same opted-in session.
export function bindProductAction(action: Action) {
	const run = current;
	if (!run?.session) return;
	return (result: Result) => {
		if (current === run) productEvent(action, result);
	};
}
