import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UsageRunFilter } from "@yonder/api-client";
import type { QuotaConfigResponse, QuotaPool } from "@yonder/protocol";
import { CACHE_MAX_AGE_MS } from "../query/client.ts";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

export function useInvite() {
	const api = useApi();
	return useQuery({ queryKey: keys.invite(), queryFn: () => api.invite(), refetchOnMount: "always" });
}

export function useResolvedInvite(code: string | null, enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.resolveInvite(code ?? ""),
		queryFn: () => api.resolveInvite(code ?? ""),
		enabled: enabled && Boolean(code),
		retry: false,
		staleTime: 30_000,
	});
}

export function useQuota() {
	const api = useApi();
	const client = useQueryClient();
	return useQuery({
		queryKey: keys.quota(),
		queryFn: async () => {
			const next = await api.quota();
			const previous = client.getQueryData<typeof next>(keys.quota());
			if (previous && previous.cycle.start !== next.cycle.start) {
				void client.invalidateQueries({ queryKey: ["usage"] });
				void client.invalidateQueries({ queryKey: keys.ledger() });
				void client.invalidateQueries({ queryKey: keys.invite() });
			}
			return next;
		},
		staleTime: 30_000,
		refetchInterval: ({ state }) => {
			const quota = state.data;
			if (!quota?.resetCards) return false;
			const deadlines = [
				quota.cycle.resetsAt,
				quota.resetCards.items[0]?.expiresAt,
				quota.membership?.wallet?.expiresAt,
			]
				.flatMap((v) => (v ? [Date.parse(v)] : []))
				.filter(Number.isFinite);
			if (!deadlines.length) return false;
			const ms = Math.min(...deadlines) - Date.now();
			return ms <= 0 ? 30_000 : Math.min(ms + 500, 86_400_000);
		},
	});
}

export function useSetQuotaAutoReset() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		retry: false,
		networkMode: "always",
		mutationFn: (settings: Parameters<typeof api.setQuotaAutoReset>[0]) => api.setQuotaAutoReset(settings),
		onSettled: async (quota) => {
			await client.cancelQueries({ queryKey: keys.quota(), exact: true });
			if (quota) client.setQueryData(keys.quota(), quota);
			else await client.invalidateQueries({ queryKey: keys.quota(), exact: true });
		},
	});
}

export function useResetQuota() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		retry: false,
		networkMode: "always",
		mutationFn: ({ cardId, expectedResetsAt }: { cardId: string; expectedResetsAt: string }) =>
			api.resetQuota(cardId, expectedResetsAt),
		onSettled: (result) => {
			if (result) client.setQueryData(keys.quota(), result);
			void Promise.all([
				client.invalidateQueries({ queryKey: keys.quota(), exact: true }),
				client.invalidateQueries({ queryKey: keys.ledger() }),
				client.invalidateQueries({ queryKey: keys.invite() }),
				client.invalidateQueries({ queryKey: ["usage"] }),
			]);
		},
	});
}

/**
 * The published quota catalog (grant sizes, overflow rules, invite rewards), shared by every screen
 * that shows more than a balance.
 *
 * `configVersion` is the revision the balance was charged under. A request goes out only when the
 * cached copy is a different revision, or is older than the 24-hour cache lifetime: a balance that
 * names the revision already held costs no request. `null` is for a screen without a balance, where the lifetime alone decides.
 *
 * The catalog is public, so it is fetched without a token, and the version doubles as its ETag: a
 * copy the server still considers current comes back as 304 and the cached one is kept.
 */
export function useQuotaConfig(configVersion: number | null = null) {
	const api = useApi();
	const queryClient = useQueryClient();
	const state = queryClient.getQueryState<QuotaConfigResponse>(keys.quotaConfig());
	const cached = state?.data;
	const fresh = cached !== undefined && state !== undefined && Date.now() - state.dataUpdatedAt < CACHE_MAX_AGE_MS;
	const needed = !fresh || (configVersion !== null && cached.version !== configVersion);
	return useQuery({
		queryKey: keys.quotaConfig(),
		queryFn: async () => {
			const next = await api.quotaConfig(cached ? `"${cached.version}"` : undefined);
			if (next) return next;
			if (cached) return cached;
			throw new Error("the quota catalog answered 304 without a cached copy");
		},
		enabled: needed,
		// Freshness is decided above, from the version and the stored age, so the fetch on a version
		// change must not be held back by the query's own stale timer.
		staleTime: 0,
		gcTime: CACHE_MAX_AGE_MS,
	});
}

export function useQuotaLedger() {
	const api = useApi();
	return useInfiniteQuery({
		queryKey: keys.ledger(),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => api.quotaLedger(pageParam),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
	});
}

export function useUsage() {
	const api = useApi();
	return useInfiniteQuery({
		queryKey: keys.usage("all"),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => api.usage(pageParam),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		staleTime: 300_000,
	});
}

/** One screen of the quota page: totals, the day-by-pool chart and where it went. */
export function useUsageOverview(range: "cycle" | "7d", pool?: QuotaPool) {
	const api = useApi();
	return useQuery({
		queryKey: keys.usageOverview(range, pool ?? "all"),
		queryFn: () => api.usageOverview({ range, ...(pool ? { pool } : {}) }),
		// Switching the range keeps the last chart on screen until the new one arrives.
		placeholderData: keepPreviousData,
		staleTime: 60_000,
	});
}

/** Spending grouped by run: one reply, one task step, one meeting note. */
export function useUsageRuns(filter: UsageRunFilter = {}) {
	const api = useApi();
	return useInfiniteQuery({
		queryKey: keys.usageRuns(JSON.stringify(filter)),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => api.usageRuns(pageParam, filter),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		staleTime: 60_000,
	});
}

/** The model calls behind one run, loaded when the reader opens it. */
export function useUsageRunCalls(run: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.usageRunCalls(run ?? ""),
		queryFn: () => api.usage(undefined, { run: run ?? "" }),
		enabled: Boolean(run),
		staleTime: 300_000,
	});
}

export function useStorageQuota() {
	const api = useApi();
	return useQuery({ queryKey: ["storage-quota"], staleTime: 0, queryFn: ({ signal }) => api.getStorageQuota(signal) });
}
export function usePointsCheckout() {
	const api = useApi();
	const quote = useMutation({ mutationFn: api.quotePoints, retry: false });
	const order = useMutation({ mutationFn: api.createPointsOrder, retry: false });
	return { quote, order };
}
