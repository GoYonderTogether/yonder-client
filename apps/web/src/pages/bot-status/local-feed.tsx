import { QueryClient, useQuery } from "@tanstack/react-query";
import { cn } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, Radar } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

type Feed = {
	batchId?: string;
	snapshotAt: string;
	updatedAt: string;
	steps: { at: string; title: string; detail: string }[];
	items: unknown[];
};

// Keep the private preview outside the app's persisted query cache.
const preview = new QueryClient();
const endpoint = "/v1/local-inspiration";
const muted = "text-caption text-[var(--color-text-tertiary)]";
const accent = "text-[var(--color-accent-text)]";
const disclosure =
	"flex min-h-[var(--hit-target)] items-center gap-[var(--spacing-1)] hover:text-[var(--color-text-primary)]";
function useFeed() {
	return useQuery(
		{
			queryKey: [endpoint],
			retry: false,
			queryFn: async ({ signal }) => {
				const response = await fetch(endpoint, { signal, redirect: "error", cache: "no-store" });
				if (!response.ok) throw Error();
				const feed: Feed = await response.json();
				if (!Array.isArray(feed.items) || !Array.isArray(feed.steps)) throw Error();
				return feed;
			},
		},
		preview,
	);
}
export function LocalLog() {
	const { data } = useFeed();
	return data ? <Log feed={data} /> : null;
}
function Log({ feed }: { feed: Feed }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const stamp = (iso: string, detail = false) =>
		new Date(iso).toLocaleString(i18n.language, {
			...(detail ? { year: "numeric", month: "short", day: "numeric" } : {}),
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
	return (
		<div className={cn(muted, "min-w-0 w-full")}>
			<button
				type="button"
				className={cn(disclosure, "gap-[var(--spacing-2)]")}
				aria-expanded={open}
				aria-label={t("ideas.explore")}
				onClick={() => setOpen(!open)}
			>
				<Radar size={ICON_SIZE.md} className={accent} aria-hidden />
				<span className="font-medium text-[var(--color-text-secondary)]">{t("ideas.explore")}</span>
				<span className="tabular-nums">{stamp(feed.updatedAt)}</span>
				<ChevronDown
					className={cn("motion-safe:transition-transform", open && "rotate-180")}
					size={ICON_SIZE.sm}
					aria-hidden
				/>
			</button>
			{open && (
				<div className="py-[var(--spacing-3)]">
					<p>{t("ideas.snapshot", { date: stamp(feed.snapshotAt, true) })}</p>
					<ol className="mt-[var(--spacing-3)] flex flex-col gap-[var(--spacing-3)]">
						{feed.steps.map((step) => (
							<li key={step.at + step.title} className="flex items-baseline gap-[var(--spacing-3)]">
								<time dateTime={step.at} className="shrink-0 tabular-nums">
									{stamp(step.at)}
								</time>
								<div>
									<div className="font-medium text-[var(--color-text-primary)]">{step.title}</div>
									<p>{step.detail}</p>
								</div>
							</li>
						))}
					</ol>
				</div>
			)}
		</div>
	);
}
