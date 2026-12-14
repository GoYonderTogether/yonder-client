import { Button } from "@yonder/ui-components";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type ChatGptProviderAdapter, type ChatGptQuota, chatGptError } from "./chatgpt-provider-settings.ts";

export function ChatGptQuotaButton({
	adapter,
	accountId,
	disabled,
	inline,
}: {
	adapter: ChatGptProviderAdapter;
	accountId: string;
	disabled?: boolean;
	inline?: boolean;
}) {
	return (
		<Quota
			key={JSON.stringify([adapter.scope, accountId])}
			adapter={adapter}
			accountId={accountId}
			disabled={!!disabled}
			inline={!!inline}
		/>
	);
}
function Quota({
	adapter,
	accountId,
	disabled,
	inline,
}: {
	adapter: ChatGptProviderAdapter;
	accountId: string;
	disabled: boolean;
	inline: boolean;
}) {
	const { t, i18n } = useTranslation();
	const [quota, setQuota] = useState<ChatGptQuota | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const lines =
		quota?.windows.map((w) => {
			const hours = w.windowSeconds / 3600;
			const percent = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
			const window =
				hours % 24 === 0
					? t("models.quotaDays", { days: hours / 24, percent })
					: t("models.quotaHours", { hours, percent });
			return w.resetsAt
				? window +
						" · " +
						t("models.quotaReset", {
							at: new Date(w.resetsAt * 1000).toLocaleString(i18n.language, {
								month: "numeric",
								day: "numeric",
								hour: "2-digit",
								minute: "2-digit",
							}),
						})
				: window;
		}) ?? [];
	if (quota?.unlimited) lines.push(t("models.chatGpt.quotaUnlimited"));
	else if (typeof quota?.credits === "number") lines.push(t("models.chatGpt.quotaCredits", { credits: quota.credits }));
	return (
		<span
			className={
				inline
					? "contents"
					: "flex items-center justify-between gap-[var(--spacing-2)] pb-[var(--spacing-2)] text-caption"
			}
		>
			<span
				className={
					inline
						? "order-last flex w-full flex-col gap-[var(--spacing-1)] pb-[var(--spacing-3)] text-caption empty:hidden"
						: "flex min-w-0 flex-col gap-[var(--spacing-1)] empty:hidden"
				}
			>
				{error ? (
					<span role="alert" className="text-[var(--color-danger)]">
						{t(`models.chatGpt.error.${error}`)}
					</span>
				) : null}
				{quota
					? lines.length
						? lines.map((line) => (
								<span key={line} className="block">
									{line}
								</span>
							))
						: t("models.chatGpt.quotaEmpty")
					: null}
			</span>
			<Button
				type="button"
				size="sm"
				variant="link"
				disabled={busy || disabled}
				onClick={async () => {
					setBusy(true);
					setError(undefined);
					try {
						setQuota(await adapter.quota(accountId));
					} catch (cause) {
						setQuota(null);
						setError(chatGptError(cause) ?? "quota");
					} finally {
						setBusy(false);
					}
				}}
			>
				{t(busy ? "app.loading" : quota ? "models.refreshStats" : "models.chatGpt.viewUsage")}
			</Button>
		</span>
	);
}
