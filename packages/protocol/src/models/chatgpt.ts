/** Device-bound settings only. Never send credentials, OAuth URLs or raw model responses. */
export interface ChatGptAction {
	operation:
		| "read"
		| "save"
		| "authorize"
		| "proxy_test"
		| "proxy_save"
		| "models"
		| "effort"
		| "share"
		| "test"
		| "primary"
		| "quota"
		| "disconnect"
		| "delete";
	accountId?: string;
	model?: string | null;
	effort?: string | null;
	proxy?: string | null;
	name?: string;
	note?: string | null;
}

export interface ChatGptRequest {
	type: "device_model.chatgpt";
	requestId: string;
	deviceId: string;
	expiresAt: string;
	action: ChatGptAction;
}

export const CHATGPT_ERRORS = [
	"invalid_settings",
	"invalid_proxy",
	"proxy_unavailable",
	"provider_busy",
	"device_unavailable",
	"account_not_found",
	"primary_failed",
	"timeout",
	"failed",
	"authorization_account_mismatch",
	"authorization_cancelled",
	"authorization_client_invalid",
	"authorization_code_expired",
	"authorization_ineligible",
	"authorization_scope_denied",
	"authorization_port_busy",
	"authorization_browser_unavailable",
	"authorization_timeout",
	"cancelled",
	"effort_unavailable",
	"invalid_request",
	"invalid_response",
	"model_not_found",
	"model_unavailable",
	"needs_reauth",
	"network_error",
	"provider_changed",
	"rate_limited",
	"refresh_too_early",
	"request_cancelled",
	"revocation_unconfirmed",
	"storage_error",
	"too_many_accounts",
	"unconfirmed_model",
	"upstream_rejected",
	"usage_limit",
] as const;

export type ChatGptReply =
	| { ok: false; error: (typeof CHATGPT_ERRORS)[number] }
	| {
			ok: true;
			proxy: string | null;
			provider: null | {
				name: string;
				note: string | null;
				saved: boolean;
				selectedAccountId: string | null;
				selectedModel: string | null;
				accounts: {
					id: string;
					status: "connected" | "needs_reauth" | "usage_limit";
					botModel: string | null;
					models: { id: string; label: string; efforts: string[]; effort: string | null }[];
				}[];
			};
			quota?: {
				windows: { usedPercent: number; windowSeconds: number; resetsAt: number | null }[];
				credits: number | null;
				unlimited: boolean;
			};
	  };

function text(value: unknown, max: number) {
	return typeof value === "string" && !!value.trim() && Array.from(value).length <= max && !/\p{Cc}/u.test(value);
}

type ValidAction = ChatGptAction &
	(
		| { operation: "read" | "delete" | "authorize" | "save" }
		| { operation: "proxy_test"; proxy: string }
		| { operation: "proxy_save"; proxy: string | null }
		| { operation: "models" | "quota" | "disconnect"; accountId: string }
		| { operation: "share"; accountId: string; model: string | null }
		| { operation: "test" | "primary"; accountId: string; model: string }
		| { operation: "effort"; accountId: string; model: string; effort: string | null }
	);
export function isChatGptAction(value: unknown): value is ValidAction {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const { operation, accountId, model, name, note, effort, proxy } = value as ChatGptAction;
	const only = (...fields: string[]) => Object.keys(value).every((key) => key === "operation" || fields.includes(key));
	const account = typeof accountId === "string" && /^[a-zA-Z0-9_-]{1,100}$/u.test(accountId);
	const details = (name === undefined || text(name, 60)) && (note === undefined || note === null || text(note, 280));
	switch (operation) {
		case "read":
		case "delete":
			return only();
		case "save":
			return (
				only("accountId", "model", "name", "note") &&
				!only() &&
				details &&
				(accountId === undefined || account) &&
				(model === undefined || model === null || text(model, 200))
			);
		case "authorize":
			return only("accountId", "name", "note") && details && (accountId === undefined || account);
		case "models":
		case "quota":
		case "disconnect":
			return only("accountId") && account;
		case "primary":
		case "test":
		case "share":
			return only("accountId", "model") && account && (text(model, 200) || (operation === "share" && model === null));
		case "effort":
			return (
				only("accountId", "model", "effort") && account && text(model, 200) && (effort === null || text(effort, 40))
			);
		case "proxy_test":
		case "proxy_save": {
			if (!only("proxy")) return false;
			if (proxy === null) return operation === "proxy_save";
			const port =
				typeof proxy === "string" ? /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})$/u.exec(proxy)?.[1] : null;
			return !!port && Number(port) > 0 && Number(port) <= 65535;
		}
		default:
			return false;
	}
}
