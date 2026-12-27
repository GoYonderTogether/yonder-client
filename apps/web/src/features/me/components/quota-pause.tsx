import { InteractionCard, SystemNotice } from "@yonder/chat-presentation";
import type { QuotaResponse } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useQuota, useResetQuota, useRunActions } from "@yonder/ui-data";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { dailyQuota, useCanEarnInviteCard } from "./quota-daily.tsx";

const frame = "w-full max-w-[21rem] self-start [--color-bg-surface:var(--color-bg-card)] [--color-border:transparent]";
const actions = "flex flex-wrap items-center justify-between gap-[var(--spacing-2)]";

export function useChatQuotaNavigation() {
	const navigate = useNavigate();
	const { pathname, search, hash } = useLocation();
	return (target: "/me/quota" | "/me/invite") =>
		navigate(target, { state: { tabLocation: pathname + search + hash, fromChatQuota: target === "/me/quota" } });
}

function spendableCard(q: QuotaResponse) {
	if (!dailyQuota(q)) return;
	const { items, canUse, usedToday, dailyLimit } = q.resetCards;
	const { remaining, daily } = q.pools.main;
	const first = items[0];
	const now = Date.now();
	if (
		canUse &&
		usedToday < dailyLimit &&
		remaining <= 0 &&
		daily &&
		daily.remaining < daily.granted &&
		first &&
		Date.parse(first.expiresAt) > now &&
		Date.parse(q.cycle.resetsAt) > now
	)
		return first.id;
}

function InviteForCard({ open }: { open: () => void }) {
	const { t } = useTranslation();
	return useCanEarnInviteCard() ? (
		<Button variant="primary" size="sm" onClick={open}>
			{t("me.quota.inviteForCard")}
		</Button>
	) : null;
}

export function QuotaReceipt({ usedCard }: { usedCard: boolean }) {
	const { t } = useTranslation();
	return (
		<div role="status" className={frame}>
			<InteractionCard
				as="div"
				title={t(usedCard ? "me.quota.cardUsed" : "me.quota.restored")}
				marker={t("me.quota.resumed")}
				markerAside
			/>
		</div>
	);
}

export function QuotaPause({
	messageId,
	userMessageId,
	runId,
	legacy,
	onResumed,
	compact = false,
}: {
	messageId: string;
	userMessageId: string;
	runId: string;
	legacy: ReactNode;
	compact?: boolean;
	onResumed?: ((runId: string, usedCard: boolean) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const open = useChatQuotaNavigation();
	const { data, refetch } = useQuota();
	const reset = useResetQuota();
	const { retry } = useRunActions();
	const [selected, setSelected] = useState<{ id: string; deadline: string }>();
	const [error, setError] = useState<"resetFailed" | "resumeError" | "quotaChanged">();
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	const [receipt, setReceipt] = useState<boolean>();
	if (receipt !== undefined) return <QuotaReceipt usedCard={receipt} />;
	if (!data || !dailyQuota(data)) return legacy;
	const { items, usedToday, dailyLimit } = data.resetCards;
	const ready = data.pools.main.remaining > 0;
	if (!ready && compact && !busy && !error)
		return (
			<SystemNotice as="div" role="note" messageId={messageId}>
				{t("me.quota.pausedTask")}
			</SystemNotice>
		);
	const first = spendableCard(data);
	const deadline = data.cycle.resetsAt;
	const confirming = selected && selected.id === first && selected.deadline === deadline;
	// Use the device time zone for both the relative day and clock, including travel.
	const at = new Date(deadline);
	const now = new Date();
	const time = Number.isFinite(at.valueOf())
		? at.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
		: "";
	const resetAt =
		at > now
			? t(at.toDateString() === now.toDateString() ? "me.quota.resetToday" : "me.quota.resetTomorrow", { time })
			: t("me.quota.refreshing");

	async function resume(card?: string) {
		if (lock.current) return;
		lock.current = true;
		setBusy(true);
		setError(undefined);
		let usedCard = reset.isSuccess;
		try {
			if (card) {
				// Confirm the exact card and cycle the user saw, even if another device changed the balance.
				const fresh = await refetch({ throwOnError: true });
				if (fresh.data && fresh.data.pools.main.remaining > 0) return;
				if (!fresh.data || fresh.data.cycle.resetsAt !== deadline || spendableCard(fresh.data) !== card) {
					setError("quotaChanged");
					return;
				}
				const restored = await reset.mutateAsync(card);
				usedCard = true;
				if (restored.pools.main.remaining <= 0) {
					setError("quotaChanged");
					return;
				}
			}
			const { message } = await retry.mutateAsync({ messageId: userMessageId, runId });
			const run = message.run;
			if (
				!run?.id ||
				run.userMessageId !== userMessageId ||
				run.id === runId ||
				!["queued", "running", "completed"].includes(run.status)
			) {
				setError("resumeError");
				return;
			}
			setReceipt(usedCard);
			onResumed?.(run.id, usedCard);
		} catch {
			setError(card && !usedCard ? "resetFailed" : "resumeError");
		} finally {
			setSelected(undefined);
			setBusy(false);
			lock.current = false;
		}
	}

	const usage = (
		<Button variant="link" size="sm" onClick={() => open("/me/quota")}>
			{t("me.quota.bannerUsage")}
		</Button>
	);
	const title = t(ready ? "me.quota.restored" : confirming ? "me.quota.confirmReset" : "me.quota.paused");
	const marker = ready ? (
		<Button variant="link" size="sm" loading={busy} onClick={() => void resume()}>
			{t("me.quota.continueTask")}
		</Button>
	) : confirming ? (
		t("me.quota.cardsAfter", { amount: items.length - 1 })
	) : (
		resetAt
	);
	return (
		<div data-message-id={messageId} data-message-system role="status" className={frame}>
			<InteractionCard
				as="div"
				title={title}
				label={title}
				marker={marker}
				markerAside={!confirming}
				detail={confirming ? t("me.quota.resumeEffect") : undefined}
			>
				{!ready && (
					<div className={actions}>
						{confirming ? (
							<>
								<Button variant="ghost" size="sm" disabled={busy} onClick={() => setSelected(undefined)}>
									{t("app.cancel")}
								</Button>
								<Button variant="primary" size="sm" loading={busy} onClick={() => void resume(selected.id)}>
									{t("me.quota.confirmContinue")}
								</Button>
							</>
						) : first ? (
							<>
								<span className="interaction-card-status">{t("me.quota.cardsLeft", { amount: items.length })}</span>
								<Button
									variant="primary"
									size="sm"
									loading={busy}
									onClick={() => {
										setError(undefined);
										setSelected({ id: first, deadline });
									}}
								>
									{t("me.quota.useContinue")}
								</Button>
							</>
						) : usedToday >= dailyLimit ? (
							<>
								<span className="interaction-card-status">{t("me.quota.cardLimitReached")}</span>
								{usage}
							</>
						) : (
							<>
								{usage}
								{!items.length && <InviteForCard open={() => open("/me/invite")} />}
							</>
						)}
					</div>
				)}
				{error && (
					<span role="alert" className="text-caption text-[var(--color-danger)]">
						{t(`me.quota.${error}`)}
					</span>
				)}
			</InteractionCard>
		</div>
	);
}
