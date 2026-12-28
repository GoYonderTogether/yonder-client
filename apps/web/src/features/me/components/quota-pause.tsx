import { InteractionCard, SystemNotice } from "@yonder/chat-presentation";
import type { QuotaResponse } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useQuota, useResetQuota, useRunActions } from "@yonder/ui-data";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { dailyQuota, useCanEarnInviteCard } from "./quota-daily.tsx";
import { share } from "./quota-share.ts";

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

type Notice = { reserved: boolean; tasks: { id: string | undefined; title: string }[]; createdAt: string };

export function QuotaPause({
	notice,
	onOpenTask,
	messageId,
	userMessageId,
	runId,
	legacy,
	onResumed,
	compact = false,
}: {
	messageId: string;
	onOpenTask?: ((id: string) => void) | undefined;
	compact?: boolean;
	onResumed?: ((runId: string, usedCard: boolean) => void) | undefined;
} & (
	| { notice: Notice; userMessageId?: never; runId?: never; legacy?: never }
	| { notice?: never; userMessageId: string; runId: string; legacy: ReactNode }
)) {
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
	if (receipt !== undefined && !notice) return <QuotaReceipt usedCard={receipt} />;
	const taskDetails = (past: boolean, titleOnly = false) =>
		notice?.tasks.map(({ id, title }) => {
			const text = titleOnly ? title : t(past ? "me.quota.pastLimit" : "me.quota.missedTasks", { titles: title });
			return id && onOpenTask ? (
				<button
					type="button"
					key={id}
					className="block text-start underline underline-offset-2"
					onClick={() => onOpenTask(id)}
				>
					{text}
				</button>
			) : (
				<span className="block" key={title}>
					{text}
				</span>
			);
		});
	const usage = (
		<Button variant="link" size="sm" onClick={() => open("/me/quota")}>
			{t("me.quota.bannerUsage")}
		</Button>
	);
	const ready = Boolean(data && data.pools.main.remaining > 0);
	// Use the device time zone for both the relative day and clock, including travel.
	const at = new Date(data?.cycle.resetsAt ?? "");
	const now = new Date();
	const time = Number.isFinite(at.valueOf())
		? at.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
		: "";
	const resetAt =
		at > now
			? t(at.toDateString() === now.toDateString() ? "me.quota.resetToday" : "me.quota.resetTomorrow", { time })
			: t("me.quota.refreshing");

	if (notice) {
		if (receipt)
			return (
				<div data-message-id={messageId} data-message-system role="status" className={frame}>
					<InteractionCard as="div" title={t("me.quota.cardUsed")} marker={t("me.quota.restored")} markerAside>
						<div className="interaction-card-status">{taskDetails(false, true)}</div>
					</InteractionCard>
				</div>
			);
		const past = (
			<SystemNotice as="div" role="note" messageId={messageId} action={usage}>
				{taskDetails(true)}
			</SystemNotice>
		);
		if (
			!data ||
			!dailyQuota(data) ||
			Date.parse(notice.createdAt) <
				Date.parse(notice.reserved ? data.cycle.start : (data.replenishedAt ?? data.cycle.start))
		)
			return past;
		if (ready && !notice.reserved) return past;
		if (notice.reserved) {
			const { remaining, daily } = data.pools.main;
			if (!ready || remaining > (data.overflow?.background?.floor ?? Number.POSITIVE_INFINITY)) return past;
			const percent = daily && !daily.extraRemaining ? share(daily.remaining, daily.granted, i18n.language) : undefined;
			return (
				<div data-message-id={messageId} data-message-system role="status" className={frame}>
					<InteractionCard as="div" title={t("me.quota.reserveTitle")} marker={resetAt} markerAside>
						<div className="interaction-card-status">{taskDetails(false)}</div>
						<span className="interaction-card-status">{t("me.quota.reserveDetail")}</span>
						<div className={actions}>
							{percent && (
								<span className="interaction-card-status">{t("me.quota.lowReminder", { amount: percent })}</span>
							)}
							{usage}
						</div>
					</InteractionCard>
				</div>
			);
		}
	}
	if (!data || !dailyQuota(data)) return legacy;
	const { items, usedToday, dailyLimit } = data.resetCards;

	if (!ready && compact && !busy && !error)
		return (
			<SystemNotice as="div" role="note" messageId={messageId}>
				{t("me.quota.pausedTask")}
			</SystemNotice>
		);
	const first = spendableCard(data);
	const deadline = data.cycle.resetsAt;
	const confirming = selected && selected.id === first && selected.deadline === deadline;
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
			// A receipt has no owner prompt. Replenishment can wake eligible work on the server.
			if (notice) {
				setReceipt(true);
				return;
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
				detail={
					confirming
						? t(notice ? "me.quota.resetOnlyEffect" : "me.quota.resumeEffect")
						: notice
							? taskDetails(false)
							: undefined
				}
			>
				{!ready && (
					<div className={actions}>
						{confirming ? (
							<>
								<Button variant="ghost" size="sm" disabled={busy} onClick={() => setSelected(undefined)}>
									{t("app.cancel")}
								</Button>
								<Button variant="primary" size="sm" loading={busy} onClick={() => void resume(selected.id)}>
									{t(notice ? "me.quota.confirmOnly" : "me.quota.confirmContinue")}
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
									{t(notice ? "me.quota.resetOnly" : "me.quota.useContinue")}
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
