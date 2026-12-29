/** `tools` pays for paid upstream calls that are not model calls, such as a web search; it never overflows. */
export type QuotaPool = "main" | "background" | "external" | "coding" | "tools";

/** `legacy` rows predate the per-pool unit and are shown but never counted in a balance. */
export type QuotaLedgerPool = QuotaPool | "legacy";

export interface QuotaPoolBalance {
	/** This cycle's allowance: what is left plus what this cycle has already spent. */
	granted: number;
	/** Spent this cycle, net of refunds. */
	used: number;
	remaining: number;
	/** 0–100, from `remaining` against this cycle's allowance; 0 when nothing was granted. */
	remainingPercent: number;
	/** Base allowance only. Total remaining above also includes non-expiring credits. */
	daily?: { granted: number; used: number; remaining: number; extraRemaining: number };
}

export interface QuotaOverflowRule {
	/** Whether an exhausted pool may draw on the main pool. */
	overflow: boolean;
	/** Multiplier applied to the amount drawn from the main pool. */
	rate: number;
	/** The main pool may not be drawn below this fixed amount; null when there is no floor. */
	floor: number | null;
}

/** Current allowance cycle in Beijing time, monthly or daily. */
export interface QuotaCycle {
	/** When this cycle started, ISO. */
	start: string;
	/** When the next allowance lands, ISO. */
	resetsAt: string;
}

export interface QuotaResponse {
	/** Only point amounts cross the preview boundary. */
	membership?: {
		checkout?: "alipay" | "preview" | "disabled";
		/** Explicit payment choices. Older clients rely on checkout alone. */
		providers?: import("../billing/billing.ts").BillingProvider[];
		wechatApp?: true;
		plans: { id: "free" | "plus" | "pro" | "max"; monthlyPoints: number; dailyPoints?: number }[];
		packs: { points: number }[];
		wallet?: {
			paused?: { tier: "plus" | "pro"; startsAt: string; expiresAt: string }[];
			tier: "free" | "plus" | "pro" | "max";
			expiresAt: string | null;
			gift: number;
			membership: number;
			purchased: number;
			invitePoints: number;
			daily?: { granted: number; remaining: number; resetsAt: string };
			legacy?: number;
			entries?: {
				points: number;
				source: "gift" | "membership" | "purchased";
				createdAt: string;
				expiresAt: string | null;
			}[];
		};
	};
	/** Latest positive shared balance entry in daily mode, ISO. This does not imply any task resumed. */
	replenishedAt?: string;
	resetCards?: {
		autoReset?: { enabled: boolean; dailyLimit: number; usedToday: number };
		items: {
			id: string;
			source: "signup" | "weekly" | "invite" | "inviter" | "campaign";
			points?: number;
			expiresAt: string;
		}[];
		usedToday: number;
		dailyLimit: number;
		capacity: number;
		canUse: boolean;
	};
	/** The main pool, repeated at the top for screens that still show a single number. */
	balance: number;
	granted: number;
	used: number;
	pools: Record<QuotaPool, QuotaPoolBalance>;
	/** The rules currently in force; the catalog itself is `/v1/quota/config`. */
	overflow: Record<QuotaPool, QuotaOverflowRule>;
	/** The config revision these figures were charged under; a change means the catalog is stale. */
	configVersion: number;
	cycle: QuotaCycle;
}

/**
 * The published catalog behind `GET /v1/quota/config`: grant sizes, overflow rules and invite
 * rewards for the account's tier. It is the same for every account on a tier, so it is cached by
 * version rather than per account, and it carries no admin-only figures.
 */
export interface QuotaConfigResponse {
	version: number;
	tier: string;
	signup: Record<QuotaPool, number>;
	monthly: Record<QuotaPool, number>;
	daily?: Record<QuotaPool, number>;
	rules: Record<QuotaPool, QuotaOverflowRule>;
	invite: { inviter: number; invitee: number; maxInvites: number };
	/** Compatibility field for older clients. The public catalog returns an empty object. */
	toolUnits: Record<string, { name: string; price: number }>;
}

export interface InviteResponse {
	pointRewards?: {
		kind?: "card" | "points";
		capacityReached?: boolean;
		points: number;
		earnedThisMonth: number;
		monthlyLimit: number;
	};
	cardRewards?: { earned: number; earnedThisMonth: number; monthlyLimit: number; capacityReached: boolean };
	code: string;
	link: string;
	stats: { invitedCount: number; grantedTotal: number };
	/** Present when the service enforces a personal invitation limit. */
	activation?: { limit: number; used: number; remaining: number };
	rewardRule: {
		newUserGets: number;
		inviterGets: number;
		maxInvites: number | null;
		/** The pool both rewards are granted into. */
		pool: QuotaPool;
	};
}

export type ResolveInviteResponse =
	| { valid: true; kind?: "personal"; inviter: { handle: string; displayName: string; avatarUrl: string | null } }
	| { valid: true; kind: "official"; inviter?: never };

export interface LedgerEntry {
	id: string;
	at: string;
	kind:
		| "grant_signup"
		| "grant_invite"
		| "grant_inviter"
		| "grant_monthly"
		| "grant_admin"
		| "expire"
		| "consume"
		| "adjust"
		| "refund";
	pool: QuotaLedgerPool;
	/** The multiplier applied when this row was drawn from the main pool for another pool. */
	rate: number;
	amount: number;
	/** The running balance of this row's own pool, not of every pool combined. */
	balanceAfter: number;
	dailyPeriod?: string;
	note?: string;
	relatedMemberId?: string;
}

export interface QuotaLedgerPage {
	items: LedgerEntry[];
	nextCursor: string | null;
	hasMore: boolean;
}

export interface UsageEntry {
	id: string;
	/** `model` is one model call; `tool` is one charged tool call (no tokens, `pool` is `tools`). */
	kind: "model" | "tool";
	at: string;
	/**
	 * The name shown to the account: a catalog display name for platform calls (`其他` when the
	 * model has none), the account's own name for its own provider, or a tool's display name
	 * (`联网搜索`, `网页读取`). Never a vendor or model id.
	 */
	model: string;
	conversationId: string | null;
	taskId: string | null;
	fallbackIndex: number;
	pool: QuotaPool;
	/** True when part of this call was drawn from the main pool after the pool ran out. */
	overflow: boolean;
	overflowRate: number | null;
	inputTokens: number | null;
	outputTokens: number | null;
	cacheWriteTokens: number | null;
	cacheReadTokens: number | null;
	usageKnown: boolean;
	/** Quota deducted for this call. */
	cost: number;
	costAmount: string | null;
	costCurrency: string | null;
	costEstimated: boolean;
	costSource: "reported" | "computed" | "unknown";
	ok: boolean;
	failReason: string | null;
	/**
	 * What the upstream said when the call failed, redacted and at most 4 KB. Only a call on the
	 * account's own provider returns it; a platform supplier's text is admin-only.
	 */
	failDetail: string | null;
}

export interface UsagePage {
	items: UsageEntry[];
	nextCursor: string | null;
	hasMore: boolean;
	summary: { calls: number; inputTokens: number; outputTokens: number; cost: number; unknownUsageCalls: number };
	daily: { date: string; calls: number; cost: number }[];
}

/**
 * What a run was for, as the quota page groups spending. `outward` is someone else talking to one
 * of my Bots on my external pool; `visiting` is me talking to someone else's Bot on my own quota.
 * A call with no run (rare: a probe or a legacy row) is `other`.
 */
export type UsagePurpose =
	| "chat"
	| "subtask"
	| "scheduled"
	| "meeting"
	| "memory"
	| "compact"
	| "outward"
	| "visiting"
	| "other";

export interface UsageTotals {
	calls: number;
	/** Quota charged, net of nothing: refunds are ledger rows, not usage. */
	cost: number;
	inputTokens: number;
	outputTokens: number;
	cacheWriteTokens: number;
	cacheReadTokens: number;
	/** Calls whose token counts the provider never reported; their cost may still be known. */
	unknownUsageCalls: number;
}

/**
 * `GET /v1/usage/overview?range=cycle|7d&pool=<pool>`: one screen of the quota page. Every figure
 * is over the range, in Asia/Shanghai days, and filtered to one pool when `pool` is given.
 * `cycle` (default) is the current quota month from its start to now.
 */
export interface UsageOverview {
	range: { kind: "cycle" | "7d"; start: string; end: string };
	totals: UsageTotals;
	/** Every day in the range, oldest first, zero-filled, so a chart needs no gap logic. */
	daily: { date: string; cost: Record<QuotaPool, number>; calls: number }[];
	byPool: Record<QuotaPool, { cost: number; calls: number }>;
	/** Sorted by cost, largest first; purposes with no calls are left out. */
	byPurpose: { purpose: UsagePurpose; cost: number; calls: number; runs: number }[];
	/** The five conversations that cost the most in the range. */
	topConversations: { conversationId: string; cost: number; runs: number }[];
}

/**
 * One unit of work as the user thinks of it: one reply, one task step, one meeting note. A run's
 * fallbacks and tool loops are several calls but one row here.
 */
export interface UsageRun {
	points?: number;
	/** The run id, or the call id for a call that had no run. */
	id: string;
	at: string;
	purpose: UsagePurpose;
	pool: QuotaPool;
	conversationId: string | null;
	/** A task, plan or meeting title when the run had one; the client names chats itself. */
	title: string | null;
	/** Display names of the models used, catalog names only, never a vendor or model id. */
	models: string[];
	/**
	 * The scene this run belongs to (chat/task/schedule/memory/proactive), so the client can name it;
	 * null for a run not open to a scene choice (a meeting, a group, a recording).
	 */
	scene: "chat" | "task" | "schedule" | "memory" | "proactive" | null;
	calls: number;
	cost: number;
	inputTokens: number;
	outputTokens: number;
	cacheWriteTokens: number;
	cacheReadTokens: number;
	/** False when any call in the run has unknown usage. */
	usageKnown: boolean;
	/** False when the run's last call failed. */
	ok: boolean;
	/** Set when part of the run was drawn from the main pool after its own pool ran out. */
	overflowRate: number | null;
}

/**
 * `GET /v1/usage/runs?cursor=&pool=&purpose=&date=YYYY-MM-DD&conversation=`, newest first.
 * `GET /v1/usage?run=<id>` lists that run's calls.
 */
export interface UsageRunPage {
	items: UsageRun[];
	nextCursor: string | null;
	hasMore: boolean;
}
