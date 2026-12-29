import { InteractionCard, SystemNotice } from "@yonder/chat-presentation";
import type { Message, QuotaResponse } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useQuota, useResetQuota, useRunActions } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { dailyQuota, useInviteRewardLabel } from "./quota-daily.tsx";
import { share } from "./quota-share.ts";
import { checkoutAvailable, PointsCheckout } from "./quota-wallet.tsx";

const frame = "w-full max-w-[21rem] self-start [--color-bg-surface:var(--color-bg-card)] [--color-border:transparent]";
const actions = "flex flex-wrap items-center justify-between gap-[var(--spacing-2)]";

export function useChatQuotaNavigation() {
	const navigate = useNavigate();
	const { pathname, search, hash } = useLocation();
	return (target: "/me/quota" | "/me/invite" | "/me/quota/storage") =>
		navigate(target, {
			state: { tabLocation: pathname + search + hash, fromChatQuota: target.startsWith("/me/quota") },
		});
}

export function StorageLimitNotice() {
	const { t } = useTranslation();
	const open = useChatQuotaNavigation();
	return (
		<span>
			{t("chat.storageFull")}{" "}
			<button
				type="button"
				className="text-[var(--color-accent-text)] whitespace-nowrap font-medium hover:underline"
				onClick={() => open("/me/quota/storage")}
			>
				{t("chat.manageStorage")}
			</button>
		</span>
	);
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
		(daily.remaining < daily.granted || q.membership?.wallet) &&
		first &&
		Date.parse(first.expiresAt) > now &&
		Date.parse(q.cycle.resetsAt) > now
	)
		return first.id;
}

function AddPoints({ checkout }: { checkout: ReturnType<typeof useCheckoutMode> }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [show, setShow] = useState(false);
	const [ordered, setOrdered] = useState(false);
	const title = t("me.quota.membership.recharge");
	function close() {
		setShow(false);
		setOrdered(false);
	}
	return (
		<>
			<Button variant="link" size="sm" onClick={() => setShow(true)}>
				{title}
			</Button>
			<Overlay
				mode={mode}
				size="small"
				mobilePresentation="sheet"
				open={show}
				onClose={close}
				title={ordered ? t("me.quota.membership.orderTitle") : title}
				closeLabel={t("app.close")}
			>
				{show && (
					<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
						<PointsCheckout checkout={checkout} onDone={close} onOrderChange={setOrdered} />
					</div>
				)}
			</Overlay>
		</>
	);
}
function InviteForCard({ open }: { open: () => void }) {
	const label = useInviteRewardLabel(true);
	return label ? (
		<Button variant="primary" size="sm" onClick={open}>
			{label}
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

type Task = { id: string | undefined; title: string } & Pick<NonNullable<Message["taskNotice"]>, "stage" | "canResume">;
type Notice = { reserved: boolean; tasks: Task[]; createdAt: string };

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
	const checkout = useCheckoutMode(data?.membership);
	const reset = useResetQuota();
	const { retry } = useRunActions();

	const [error, setError] = useState<"resetFailed" | "resumeError" | "quotaChanged">();
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	const [receipt, setReceipt] = useState<boolean>();
	if (receipt !== undefined && !notice) return <QuotaReceipt usedCard={receipt} />;
	const mixed = notice?.tasks.some((task) => task.canResume) && notice.tasks.some((task) => !task.canResume);
	const taskDetails = (past: boolean, titleOnly = false) =>
		notice?.tasks.map(({ id, title, stage, canResume }) => {
			const description = titleOnly
				? title
				: !past && stage
					? t("me.quota.stoppedAt", { title, stage: t(`me.quota.stages.${stage}`) })
					: t(past ? "me.quota.pastLimit" : "me.quota.missedTasks", { titles: title });
			const text =
				!past && !notice.reserved && mixed ? (
					<>
						{description} · {t(canResume ? "me.quota.eligible" : "me.quota.reviewTask")}
					</>
				) : (
					description
				);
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
	const resetAt = data?.membership?.wallet
		? data.membership.wallet.daily
			? t("me.quota.membership.atFour")
			: undefined
		: at > now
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
			const percent =
				!data.membership?.wallet && daily && !daily.extraRemaining
					? share(daily.remaining, daily.granted, i18n.language)
					: undefined;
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

	if (!ready && compact && !busy && !error && !data.membership?.wallet)
		return (
			<SystemNotice as="div" role="note" messageId={messageId}>
				{t("me.quota.pausedTask")}
			</SystemNotice>
		);
	const first = spendableCard(data);

	const deadline = data.cycle.resetsAt;
	const canResume = !notice || notice.tasks.every((task) => task.canResume);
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
				const restored = await reset.mutateAsync({ cardId: card, expectedResetsAt: deadline });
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
			setBusy(false);
			lock.current = false;
		}
	}

	const title = t(
		ready ? "me.quota.restored" : data.membership?.wallet ? "me.quota.membership.empty" : "me.quota.paused",
	);
	const marker = ready ? (
		<Button variant="link" size="sm" loading={busy} onClick={() => void resume()}>
			{t("me.quota.continueTask")}
		</Button>
	) : (
		resetAt
	);
	return (
		<div data-message-id={messageId} data-message-system role="status" className={frame}>
			<InteractionCard as="div" title={title} label={title} marker={marker} markerAside>
				{notice && <div className="interaction-card-status">{taskDetails(false)}</div>}
				{first && data.membership?.wallet && items[0]?.points ? (
					<span className="interaction-card-status">
						{t("me.quota.membership.freeCard", { points: items[0].points })}
					</span>
				) : (
					first &&
					!canResume &&
					!mixed && <span className="interaction-card-status">{t("me.quota.resetOnlyEffect")}</span>
				)}
				{!ready && (
					<div className={actions}>
						{first ? (
							<>
								<span className="interaction-card-status">{t("me.quota.cardsLeft", { amount: items.length })}</span>
								<Button
									variant="primary"
									size="sm"
									loading={busy}
									onClick={() => {
										setError(undefined);
										void resume(first);
									}}
								>
									{t(canResume ? "me.quota.useContinue" : "me.quota.resetOnly")}
								</Button>
							</>
						) : data.membership?.wallet ? (
							<>
								{usedToday >= dailyLimit && (
									<span className="interaction-card-status">{t("me.quota.cardLimitReached")}</span>
								)}
								{checkoutAvailable(checkout) ? <AddPoints checkout={checkout} /> : usage}
								{usedToday < dailyLimit && !items.length && <InviteForCard open={() => open("/me/invite")} />}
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
