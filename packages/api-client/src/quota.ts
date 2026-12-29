import type {
	BillingProvider,
	CheckoutOrder,
	QuotaConfigResponse,
	QuotaLedgerPage,
	QuotaPool,
	QuotaResponse,
	UsageOverview,
	UsagePage,
	UsagePurpose,
	UsageRunPage,
	WechatAppPayAction,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export const ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024;

export interface StorageQuota {
	retention?: { days: number; temporaryBytes: number; nextExpiry: string | null };
	/** Older servers expose separate category limits and no shared allowance. */
	total?: { usedBytes: number; limitBytes: number };
	tier?: "free" | "plus" | "pro" | "max";
	duplicateBytes?: number;
	limits?: Record<"free" | "plus" | "pro" | "max", number>;
	attachments: { limitBytes: number; usedBytes: number };
	meetings: { limitBytes: number | null; usedBytes: number };
	maxAttachmentBytes: number;
}

export function fetchStorageQuota(client: ApiClient, signal?: AbortSignal): Promise<StorageQuota> {
	return client.request("/v1/storage/quota", signal ? { signal } : undefined);
}

export function formatStorageBytes(bytes: number, locale: string): string {
	const whole = Math.max(0, bytes);
	const mib = 1024 * 1024;
	const value = whole / mib;
	const measure = value >= 1024 ? { amount: value / 1024, unit: "GiB" } : { amount: value, unit: "MiB" };
	const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(measure.amount);
	return `${formatted} ${measure.unit}`;
}

export type PointsSelection = { yuan: number } | { plan: "plus" | "pro" | "max" };

interface PointsOffer {
	points: number;
	dailyPoints?: number;
	amountMinor?: number;
	currency?: "CNY";
	provider?: BillingProvider;
	providers?: BillingProvider[];
	wechatApp?: true;
}

export interface UsageRunFilter {
	range?: "cycle" | "7d";
	pool?: QuotaPool;
	purpose?: UsagePurpose;
	/** `YYYY-MM-DD`, an Asia/Shanghai day. */
	date?: string;
	conversation?: string;
}

function query(params: Record<string, string | undefined>): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
	const text = search.toString();
	return text ? `?${text}` : "";
}

/** Quota, the published catalog, the ledger and usage. */
export function quotaEndpoints(client: ApiClient) {
	return {
		getStorageQuota: (signal?: AbortSignal) => fetchStorageQuota(client, signal),

		quotePoints(selection: PointsSelection): Promise<PointsOffer> {
			return client.request("/v1/quota/quote", { body: selection });
		},
		createPointsOrder(
			selection: PointsSelection & {
				requestKey: string;
				amountMinor?: number;
				provider?: BillingProvider;
				wechatApp?: true;
			},
		): Promise<
			PointsOffer & Omit<CheckoutOrder, "action"> & { action?: CheckoutOrder["action"] | WechatAppPayAction }
		> {
			return client.request("/v1/quota/orders", { body: selection });
		},
		setQuotaAutoReset(settings: { enabled: boolean; dailyLimit: number }): Promise<QuotaResponse> {
			return client.request("/v1/quota/auto-reset", { method: "PUT", body: settings });
		},
		resetQuota(cardId: string, expectedResetsAt: string): Promise<QuotaResponse> {
			return client.request("/v1/quota/reset", { body: { cardId, expectedResetsAt } });
		},
		quota(): Promise<QuotaResponse> {
			return client.request("/v1/quota");
		},

		/**
		 * The published catalog: grant sizes, overflow rules and invite rewards for a tier.
		 *
		 * `etag` is the cached version as the server quoted it (`"<version>"`). A 304 means the copy
		 * is still current and this resolves to `undefined`, so the caller keeps what it has.
		 */
		quotaConfig(etag?: string): Promise<QuotaConfigResponse | undefined> {
			return client.request("/v1/quota/config", {
				authenticated: false,
				...(etag ? { ifNoneMatch: etag } : {}),
				allowNotModified: true,
			});
		},

		quotaLedger(cursor?: string): Promise<QuotaLedgerPage> {
			const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
			return client.request(`/v1/quota/ledger${query}`);
		},

		/** Model calls, newest first; `run` narrows to one run's calls. */
		usage(cursor?: string, filter: { run?: string } = {}): Promise<UsagePage> {
			return client.request(`/v1/usage${query({ cursor, run: filter.run })}`);
		},

		/** One screen of the quota page: totals, a day-by-pool chart and where it went. */
		usageOverview(filter: { range?: "cycle" | "7d"; pool?: QuotaPool } = {}): Promise<UsageOverview> {
			return client.request(`/v1/usage/overview${query(filter)}`);
		},

		/** Spending grouped by run, the way the user remembers it: one reply, one task step. */
		usageRuns(cursor?: string, filter: UsageRunFilter = {}): Promise<UsageRunPage> {
			return client.request(`/v1/usage/runs${query({ cursor, ...filter })}`);
		},
	};
}
