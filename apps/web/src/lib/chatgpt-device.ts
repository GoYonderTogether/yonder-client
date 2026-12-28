import {
	CHATGPT_ERRORS,
	type ChatGptAction,
	type ChatGptReply,
	type ChatGptRequest,
	isChatGptAction,
} from "@yonder/protocol";
import type { ChatGptProvider, ChatGptProviderAdapter } from "../features/me/components/chatgpt-provider-settings.ts";
import { beginDeviceWork } from "./device-work.ts";
import type { LocalFilesContext } from "./local-files.ts";

type Success = Extract<ChatGptReply, { ok: true }>;

// Project only the settings the caller needs. Never serialize the native provider or its error.
function settings(provider: ChatGptProvider | null): Success["provider"] {
	if (!provider) return null;
	const { name, note, saved, selectedAccountId, selectedModel, accounts } = provider;
	return {
		name,
		note,
		saved,
		selectedAccountId,
		selectedModel,
		accounts: accounts.map(({ id, status, botModel, modelEfforts, models }) => ({
			id,
			status,
			botModel: botModel ?? null,
			models: models.map(({ id, label, efforts }) => ({
				id,
				label,
				efforts: efforts ?? [],
				effort: modelEfforts?.[id] ?? null,
			})),
		})),
	};
}

function failure(cause: unknown): ChatGptReply {
	const code = cause instanceof Error ? cause.message : cause;
	return { ok: false, error: CHATGPT_ERRORS.find((item) => item === code) ?? "failed" };
}

async function execute(
	adapter: ChatGptProviderAdapter,
	action: ChatGptAction,
	signal: AbortSignal,
): Promise<ChatGptReply> {
	if (!isChatGptAction(action)) return { ok: false, error: "invalid_request" };
	const { operation, accountId, model, proxy, effort } = action;
	if (!adapter.proxy) return { ok: false, error: "device_unavailable" };
	const provider = await adapter.read();
	signal.throwIfAborted();
	const account = provider?.accounts.find((item) => item.id === accountId);
	if (accountId && !account) return { ok: false, error: "account_not_found" };
	const details = {
		name: action.name ?? provider?.name ?? "OpenAI",
		note: action.note === undefined ? (provider?.note ?? null) : action.note,
	};
	let quota: Success["quota"];
	switch (operation) {
		case "read":
			break;
		case "proxy_test":
			await adapter.proxy.test(proxy);
			break;
		case "proxy_save":
			if (proxy) await adapter.proxy.test(proxy);
			signal.throwIfAborted();
			await adapter.proxy.save(proxy ?? null);
			break;
		case "authorize": {
			const cancel = () => void adapter.cancel().catch(() => {});
			signal.addEventListener("abort", cancel, { once: true });
			let authorized: ChatGptProvider;
			try {
				authorized = await adapter.authorize(accountId, details);
			} finally {
				signal.removeEventListener("abort", cancel);
			}
			signal.throwIfAborted();
			const connected =
				accountId ??
				authorized.accounts.find((item) => !provider?.accounts.some((old) => old.id === item.id))?.id ??
				authorized.selectedAccountId;
			if (connected) await adapter.models(connected);
			break;
		}
		case "save": {
			if (!provider) return { ok: false, error: "account_not_found" };
			const selectedAccountId = accountId ?? provider.selectedAccountId;
			const selectedModel =
				model !== undefined
					? model
					: selectedAccountId === provider.selectedAccountId
						? provider.selectedModel
						: (account?.models[0]?.id ?? null);
			await adapter.save({ ...details, selectedAccountId, selectedModel });
			break;
		}
		case "delete":
			await adapter.remove();
			break;
		case "disconnect":
			await adapter.disconnect(accountId);
			break;
		case "models":
			await adapter.models(accountId);
			break;
		case "effort":
			if (!adapter.setEffort) return { ok: false, error: "device_unavailable" };
			await adapter.setEffort(accountId, model, effort ?? null);
			break;
		case "quota": {
			const result = await adapter.quota(accountId);
			quota = {
				unlimited: result.unlimited,
				credits: result.credits ?? null,
				windows: result.windows.map(({ usedPercent, windowSeconds, resetsAt }) => ({
					usedPercent,
					windowSeconds,
					resetsAt: resetsAt ?? null,
				})),
			};
			break;
		}
		case "test":
		case "share":
		case "primary": {
			if (model && !account?.models.some((item) => item.id === model)) return { ok: false, error: "model_unavailable" };
			if (operation !== "share") {
				const result = await adapter.test(accountId, model);
				if (!result.text.trim()) return { ok: false, error: "invalid_response" };
				if (operation === "test") break;
			}
			signal.throwIfAborted();
			if (!adapter.share || (operation === "primary" && !adapter.makePrimary))
				return { ok: false, error: "device_unavailable" };
			if (model && (provider?.selectedAccountId !== accountId || provider?.selectedModel !== model)) {
				await adapter.save({ ...details, selectedAccountId: accountId, selectedModel: model });
				signal.throwIfAborted();
			}
			await adapter.share(accountId, model ?? null);
			signal.throwIfAborted();
			if (operation === "primary" && adapter.makePrimary) await adapter.makePrimary(accountId, model, signal);
			break;
		}
	}
	signal.throwIfAborted();
	const result = operation === "read" ? provider : await adapter.read();
	return { ok: true, provider: settings(result), proxy: await adapter.proxy.read(), ...(quota ? { quota } : {}) };
}

/** One active settings operation per signed-in desktop. Keep completed IDs through expiry. */
export function chatGptDevice(
	context: LocalFilesContext,
	adapter: ChatGptProviderAdapter | undefined,
	post: (id: string, reply: ChatGptReply, signal: AbortSignal) => Promise<unknown>,
) {
	if (!adapter?.proxy || adapter.scope !== `${context.ownerId}:${context.deviceId}:${context.sessionId}`) return;
	const seen = new Map<string, number>();
	let pending: { id: string; controller: AbortController } | undefined;
	return {
		cancel(id?: string) {
			if (pending && (!id || pending.id === id)) pending.controller.abort();
		},
		async run(request: ChatGptRequest) {
			const { requestId: id, deviceId, expiresAt, action } = request;
			const now = Date.now();
			const deadline = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
			if (
				deviceId !== context.deviceId ||
				typeof id !== "string" ||
				!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(id) ||
				!Number.isFinite(deadline) ||
				deadline <= now ||
				deadline > now + 245_000 ||
				seen.has(id)
			)
				return;
			for (const [key, end] of seen) if (end <= now) seen.delete(key);
			if (seen.size >= 512) return;
			seen.set(id, deadline);
			const controller = new AbortController();
			const signal = controller.signal;
			const timer = setTimeout(() => controller.abort(), deadline - now);
			const finish = beginDeviceWork();
			try {
				let reply: ChatGptReply;
				if (pending) reply = { ok: false, error: "provider_busy" };
				else {
					pending = { id, controller };
					reply = await execute(adapter, action, signal).catch(failure);
				}
				if (!signal.aborted && Date.now() < deadline) await post(id, reply, signal).catch(() => {});
			} finally {
				clearTimeout(timer);
				if (pending?.id === id) pending = undefined;
				finish();
			}
		},
	};
}
