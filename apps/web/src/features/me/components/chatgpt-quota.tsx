import { QueryClient, useQuery } from "@tanstack/react-query";
import { cn } from "@yonder/ui-components";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type ChatGptProviderAdapter, chatGptError } from "./chatgpt-provider-settings.ts";

// Never pass subscription windows or local account IDs through the persisted app cache.
const usage = new QueryClient({
	defaultOptions: {
		queries: {
			retry: false,
			staleTime: 60_000,
			gcTime: 90_000,
			refetchOnWindowFocus: false,
			networkMode: "always",
		},
	},
});

export function ChatGptQuotaButton({
	adapter,
	accountId,
	renderRow,
	disabled,
}: {
	adapter: ChatGptProviderAdapter;
	accountId: string;
	disabled?: boolean;
	renderRow?: (summary: ReactNode, refresh: ReactNode) => ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const { data, error, isFetching, refetch } = useQuery(
		{
			queryKey: [adapter.scope, accountId],
			queryFn: async () => {
				try {
					return await adapter.quota(accountId);
				} catch (cause) {
					throw new Error(chatGptError(cause) ?? "quota");
				}
			},
		},
		usage,
	);
	const lastClick = useRef(-Infinity);
	const windows = (data?.windows ?? []).map((w) => {
		const hours = w.windowSeconds / 3600;
		const percent = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
		const days = hours % 24 === 0;
		const label = days ? t("models.chatGpt.days", { days: hours / 24 }) : t("models.chatGpt.hours", { hours });
		const summary = days
			? t("models.quotaDays", { days: hours / 24, percent })
			: t("models.quotaHours", { hours, percent });
		const at = w.resetsAt
			? new Date(w.resetsAt * 1000).toLocaleString(i18n.language, {
					month: "numeric",
					day: "numeric",
					hour: "2-digit",
					minute: "2-digit",
				})
			: null;
		return { percent, label, detail: at ? `${summary} · ${t("models.quotaReset", { at })}` : summary };
	});
	const credit = data?.unlimited
		? t("models.chatGpt.quotaUnlimited")
		: typeof data?.credits === "number"
			? t("models.chatGpt.quotaCredits", { credits: data.credits })
			: null;
	const failure = error ? t(`models.chatGpt.error.${error.message}`) : null;
	const empty = data ? t("models.chatGpt.quotaEmpty") : t("app.loading");
	const details = [failure, ...windows.map((w) => w.detail), credit].filter(Boolean).join("\n") || empty;
	const summary = (
		<>
			{windows.length ? (
				<span className="grid min-w-0 flex-1 grid-cols-[auto_1fr_auto] items-center gap-x-1 sm:gap-x-2 text-start">
					{windows.map(({ label, detail, percent }) => (
						<span key={detail} className="contents">
							<span className="whitespace-nowrap">{label}</span>
							<span className="h-1 overflow-hidden rounded-full bg-[var(--color-border-default)]">
								<span
									className={cn(
										"block h-full rounded-full motion-safe:transition-[width]",
										percent <= 10 ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]",
									)}
									style={{ width: `${percent}%` }}
								/>
							</span>
							<span
								className={cn(
									"text-end font-medium",
									percent <= 10 ? "text-[var(--color-warning)]" : "text-[var(--color-text-primary)]",
								)}
							>
								<span className="hidden sm:inline text-[var(--color-text-tertiary)] font-normal">
									{t("models.chatGpt.remaining")}{" "}
								</span>
								<span>{percent}%</span>
							</span>
						</span>
					))}
				</span>
			) : (
				<span className="min-w-0 text-end">{credit ?? (!failure && empty)}</span>
			)}
			{failure ? (
				<span role="alert" className={cn("text-[var(--color-danger)]", data && "sr-only")}>
					{failure}
				</span>
			) : null}
		</>
	);
	const refresh = (
		<button
			type="button"
			aria-label={t("models.chatGpt.refreshUsage")}
			aria-description={details}
			title={details}
			aria-busy={isFetching}
			disabled={disabled || isFetching}
			onClick={() => {
				const now = performance.now();
				if (now - lastClick.current < 600) return;
				lastClick.current = now;
				void refetch({ cancelRefetch: false });
			}}
			className={
				renderRow
					? "grid size-[var(--control-md)] shrink-0 place-items-center rounded-full text-[var(--color-text-secondary)] enabled:hover:bg-[var(--color-bg-hover)] focus-visible:outline-[var(--color-accent)]"
					: "flex w-56 max-w-[52%] shrink-0 items-center justify-end gap-1 sm:gap-2 rounded-[var(--radius-control-sm)] px-1 sm:px-2 py-1 text-caption text-[var(--color-text-secondary)] tabular-nums enabled:hover:bg-[var(--color-bg-hover)] focus-visible:outline-[var(--color-accent)]"
			}
		>
			{!renderRow && summary}
			<RefreshCw
				aria-hidden
				className={cn(
					"size-3.5 shrink-0",
					isFetching && "motion-safe:animate-spin",
					failure && "text-[var(--color-danger)]",
				)}
			/>
		</button>
	);
	return renderRow
		? renderRow(
				<span
					title={details}
					className="flex min-w-0 flex-1 text-caption tabular-nums text-[var(--color-text-secondary)]"
				>
					{summary}
				</span>,
				refresh,
			)
		: refresh;
}
