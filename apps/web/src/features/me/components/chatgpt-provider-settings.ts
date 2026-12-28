import { type RefObject, useLayoutEffect, useRef, useState } from "react";

/** One rate-limit window: how much is used and when it resets (unix seconds). */
export interface ChatGptQuotaWindow {
	usedPercent: number;
	windowSeconds: number;
	resetsAt?: number | null;
}

export interface ChatGptQuota {
	windows: ChatGptQuotaWindow[];
	credits?: number | null;
	unlimited: boolean;
}

export interface ChatGptAccount {
	botModel?: string | null;
	botEndpointId?: string;
	modelEfforts?: Record<string, string>;
	id: string;
	email: string | null;
	status: "connected" | "needs_reauth" | "usage_limit";
	models: { id: string; label: string; efforts?: string[] }[];
}

interface ChatGptDetails {
	name: string;
	note: string | null;
}

interface ChatGptSettings extends ChatGptDetails {
	selectedAccountId: string | null;
	selectedModel: string | null;
}

export interface ChatGptProvider extends ChatGptSettings {
	saved: boolean;
	accounts: ChatGptAccount[];
}

export interface ChatGptProviderAdapter {
	scope: string;
	deviceId?: string;
	proxy?: {
		read(): Promise<string | null>;
		test(proxy: string): Promise<void>;
		save(proxy: string | null): Promise<void>;
	};
	read(): Promise<ChatGptProvider | null>;
	subscribe(onChanged: (proxy?: string | null) => void): () => void;
	authorize(accountId?: string, details?: ChatGptDetails): Promise<ChatGptProvider>;
	cancel(): Promise<void>;
	save(settings: ChatGptSettings): Promise<ChatGptProvider>;
	setEffort?(accountId: string, model: string, effort: string | null): Promise<ChatGptProvider>;
	makePrimary?(accountId: string, model: string, signal?: AbortSignal): Promise<void>;
	share?(accountId: string, model: string | null): Promise<ChatGptProvider>;
	disconnect(accountId: string): Promise<ChatGptProvider>;
	test(accountId: string, model: string): Promise<{ text: string }>;
	models(accountId: string): Promise<ChatGptProvider>;
	remove(): Promise<void>;
	/** How much of the subscription is left, as ChatGPT itself reports it. */
	quota(accountId: string): Promise<ChatGptQuota>;
}

function settings(provider: ChatGptProvider | null): ChatGptSettings {
	return {
		name: provider?.name ?? "OpenAI",
		note: provider?.note ?? null,
		selectedAccountId: provider?.selectedAccountId ?? null,
		selectedModel: provider?.selectedModel ?? null,
	};
}

export function providerDetails(draft: ChatGptSettings): ChatGptDetails | null {
	const name = draft.name.trim();
	const note = draft.note?.trim() || null;
	return !name || [...name].length > 60 || (note && [...note].length > 280) || /\p{Cc}/u.test(name + (note ?? ""))
		? null
		: { name, note };
}

export function selectAccount(draft: ChatGptSettings, account: ChatGptAccount): ChatGptSettings {
	return {
		...draft,
		selectedAccountId: account.id,
		selectedModel: account.models.find(({ id }) => id === draft.selectedModel)?.id ?? account.models[0]?.id ?? null,
	};
}

function same(first: ChatGptSettings, second: ChatGptSettings): boolean {
	return (
		first.name === second.name &&
		first.note === second.note &&
		first.selectedAccountId === second.selectedAccountId &&
		first.selectedModel === second.selectedModel
	);
}

export function useChatGptSettings(
	adapter: ChatGptProviderAdapter,
	provider: ChatGptProvider | null,
	onChange: (next: ChatGptProvider | null) => void,
	active: RefObject<boolean>,
) {
	const [draft, setDraft] = useState(() => settings(provider));
	const [saveError, setSaveError] = useState<"invalid_settings" | "save" | null>(null);
	const [writing, setWriting] = useState<ChatGptSettings | null>(null);
	const saved = useRef(settings(provider));
	const queue = useRef<{ next: ChatGptSettings; promise: Promise<boolean> } | null>(null);

	// Changes from another local editor or a Bot must not replace a field still being typed.
	useLayoutEffect(() => {
		if (writing) return;
		const previous = saved.current;
		const next = settings(provider);
		if (same(previous, next)) return;
		saved.current = next;
		setDraft((current) => ({
			...next,
			name: current.name === previous.name ? next.name : current.name,
			note: current.note === previous.note ? next.note : current.note,
		}));
	}, [provider, writing]);

	function accept(next: ChatGptProvider, replace = false) {
		const snapshot = settings(next);
		const previousSaved = saved.current;
		saved.current = snapshot;
		onChange(next);
		setDraft((previous) => {
			if (replace) return snapshot;
			const changedSelection =
				previous.selectedAccountId !== previousSaved.selectedAccountId ||
				previous.selectedModel !== previousSaved.selectedModel;
			if (changedSelection && next.accounts.some(({ id }) => id === previous.selectedAccountId)) return previous;
			return { ...previous, selectedAccountId: snapshot.selectedAccountId, selectedModel: snapshot.selectedModel };
		});
	}

	function persist(candidate: ChatGptSettings) {
		setDraft(candidate);
		if (!provider?.saved) return Promise.resolve(true);
		const details = providerDetails(candidate);
		if (!details) {
			setSaveError("invalid_settings");
			return Promise.resolve(false);
		}
		const next = { ...candidate, ...details };
		if (queue.current && same(queue.current.next, next)) return queue.current.promise;
		if (!queue.current && same(saved.current, next)) {
			setDraft(next);
			setSaveError(null);
			return Promise.resolve(true);
		}
		setSaveError(null);
		setWriting(next);
		const previous = queue.current?.promise ?? Promise.resolve(true);
		const promise = previous
			.then(async () => {
				if (same(saved.current, next)) return true;
				try {
					const result = await adapter.save(next);
					if (active.current) {
						const snapshot = settings(result);
						saved.current = snapshot;
						onChange(result);
						setDraft((current) => (same(candidate, current) ? snapshot : current));
						setSaveError(null);
					}
					return true;
				} catch {
					if (active.current) setSaveError("save");
					return false;
				}
			})
			.finally(() => {
				if (queue.current?.promise === promise) {
					queue.current = null;
					if (active.current) setWriting(null);
				}
			});
		queue.current = { next, promise };
		return promise;
	}

	const details = providerDetails(draft);
	const normalized = details ? { ...draft, ...details } : draft;
	return {
		draft,
		setDraft,
		saveError,
		accept,
		persist,
		waitForSave: () => queue.current?.promise,
		dirty: !same(normalized, settings(provider)) && (!writing || !same(normalized, writing)),
	};
}

/** Only translate known local error codes. Never display raw upstream details. */
export function chatGptError(cause: unknown): string | undefined {
	const code = typeof cause === "string" ? cause : cause instanceof Error ? cause.message : undefined;
	switch (code) {
		case "authorization_cancelled":
		case "cancelled":
		case "needs_reauth":
		case "usage_limit":
		case "revocation_unconfirmed":
		case "authorization_timeout":
		case "authorization_ineligible":
		case "authorization_scope_denied":
		case "authorization_account_mismatch":
		case "authorization_browser_unavailable":
		case "authorization_code_expired":
		case "authorization_port_busy":
		case "refresh_too_early":
		case "too_many_accounts":
		case "invalid_settings":
		case "invalid_proxy":
		case "proxy_unavailable":
		case "storage_error":
		case "network_error":
		case "model_unavailable":
		case "rate_limited":
		case "upstream_rejected":
		case "invalid_response":
		case "timeout":
			return code;
		case "connection_interrupted":
		case "endpoint_unavailable":
			return "network_error";
		case "insufficient_quota":
			return "usage_limit";
		default:
			return undefined;
	}
}

/** The caller must obtain explicit consent for both the test and Bot access. */
export async function testAndPromoteSubscription(
	adapter: ChatGptProviderAdapter,
	accountId: string,
	model: string,
	step: {
		active: () => boolean;
		syncing: () => void;
		granted?: (provider: ChatGptProvider) => void;
		expectedGrant?: string | null;
		signal?: AbortSignal;
	},
) {
	if (!adapter.share || !adapter.makePrimary) throw new Error("model_unavailable");
	const result = await adapter.test(accountId, model).catch((cause) => {
		throw chatGptError(cause) ?? "test";
	});
	if (!result.text.trim()) throw new Error("invalid_response");
	if (!step.active()) return;
	step.syncing();
	const current = await adapter.read();
	const account = current?.accounts.find((item) => item.id === accountId);
	if (!current || !account?.models.some((item) => item.id === model)) throw new Error("model_unavailable");
	if (account.status !== "connected") throw new Error(account.status);
	if (
		step.expectedGrant !== undefined &&
		account.botModel &&
		account.botModel !== model &&
		account.botModel !== step.expectedGrant
	)
		throw new Error("grant_changed");
	if (!step.active()) return;
	// The native relay requires the exact saved account and model before granting access.
	if (current.selectedAccountId !== accountId || current.selectedModel !== model) {
		const saved = await adapter.save({
			name: current.name,
			note: current.note,
			selectedAccountId: accountId,
			selectedModel: model,
		});
		if (saved.selectedAccountId !== accountId || saved.selectedModel !== model) throw new Error("model_unavailable");
	}
	if (!step.active()) return;
	const approved =
		account.botModel === model && account.botEndpointId ? current : await adapter.share(accountId, model);
	if (!step.active()) return;
	const grant = approved.accounts.find((item) => item.id === accountId);
	if (grant?.botModel !== model || !grant.botEndpointId) throw new Error("model_unavailable");
	step.granted?.(approved);
	await adapter.makePrimary(accountId, model, step.signal);
	return true;
}
