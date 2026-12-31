import type { QuotaResponse } from "@yonder/protocol";
import { Button, Listbox, ListGroup, ListRow, ListSwitch, ListValue } from "@yonder/ui-components";
import { useInvite, useResetQuota, useSetQuotaAutoReset } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { WalletCards } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { referralLabel } from "./invite-reward.ts";
import { PoolMeter, remainingPercent } from "./quota-chart.tsx";
import { QuotaMembership } from "./quota-membership.tsx";
import { formatPoints } from "./quota-points.ts";
import { cycleTime, extraMultiple, resetLabel, share } from "./quota-share.ts";
import { WalletHome } from "./quota-wallet.tsx";

export type DailyQuota = QuotaResponse & { resetCards: NonNullable<QuotaResponse["resetCards"]> };
export function dailyQuota(q: QuotaResponse): q is DailyQuota {
	return Boolean(q.resetCards && q.pools.main.daily);
}

export function useInviteRewardLabel(paused = false) {
	const { t } = useTranslation();
	const invite = useInvite().data;
	if (invite?.pointRewards) {
		return invite.activation?.remaining !== 0
			? referralLabel(t, invite.pointRewards, paused ? "action" : "detail")
			: undefined;
	}
	const reward = invite?.cardRewards;
	return reward &&
		!reward.capacityReached &&
		reward.earnedThisMonth < reward.monthlyLimit &&
		invite?.activation?.remaining !== 0
		? t(paused ? "me.quota.inviteForCard" : "me.quota.both")
		: undefined;
}

function InviteRow({ open }: { open: () => void }) {
	const { t } = useTranslation();
	const subtitle = useInviteRewardLabel();
	return <ListRow title={t("inviteExperience.title")} subtitle={subtitle} chevron onClick={open} />;
}

function AutoReset({
	settings,
	limit,
}: {
	limit?: number;
	settings: NonNullable<DailyQuota["resetCards"]["autoReset"]>;
}) {
	const { t } = useTranslation();
	const { enabled, usedToday } = settings;
	const dailyLimit = Math.min(limit ?? 10, settings.dailyLimit);
	const save = useSetQuotaAutoReset();
	return (
		<ListGroup>
			<ListSwitch
				title={t("me.quota.autoReset")}
				subtitle={t(limit ? "me.quota.membership.autoDetail" : "me.quota.autoResetDetail", { limit: dailyLimit })}
				checked={enabled}
				onChange={(value) => save.mutate({ enabled: value, dailyLimit })}
				busy={save.isPending}
				error={save.isError ? t("me.quota.saveFailed") : undefined}
			/>
			{enabled && (
				<li
					data-list-row
					className="flex items-center justify-between gap-[var(--spacing-2)] px-[var(--spacing-4)] py-[var(--spacing-3)]"
				>
					<div>
						<p className="text-body">{t("me.quota.autoLimit")}</p>
						<p className="text-caption text-[var(--color-text-secondary)]">
							{t("me.quota.autoUsed", { amount: usedToday })}
						</p>
					</div>
					<Listbox
						className="min-w-[5rem]"
						inline
						label={t("me.quota.autoLimit")}
						value={String(dailyLimit)}
						options={Array.from({ length: limit ?? 10 }, (_, i) => ({
							value: String(i + 1),
							label: t("me.quota.cardCount", { amount: i + 1 }),
						}))}
						disabled={save.isPending}
						onChange={(value) => save.mutate({ enabled, dailyLimit: Number(value) })}
					/>
				</li>
			)}
		</ListGroup>
	);
}

type HomeProps = { quota: DailyQuota; open: (page: string) => void };
function PointsHome({ quota, open }: HomeProps) {
	const { t } = useTranslation();
	const label = useInviteRewardLabel(true);
	const [plans, setPlans] = useState(false);
	const [selection, setSelection] = useState<string>();
	const catalog = quota.membership;
	if (!catalog?.wallet) return null;
	if (plans)
		return (
			<QuotaMembership
				catalog={catalog}
				initialPlan={selection}
				onSelect={setSelection}
				onOpen={(page) => (page ? open(page) : setPlans(false))}
			/>
		);
	return (
		<WalletHome
			quota={quota}
			catalog={catalog}
			wallet={catalog.wallet}
			open={(page) => (page === "plans" ? setPlans(true) : open(page))}
			invite={label ?? t("inviteExperience.title")}
			cards={(close) => (
				<CardsPage
					quota={quota}
					open={(page) => {
						close();
						open(page);
					}}
					onRedeemed={close}
				/>
			)}
		/>
	);
}
export function DailyHome({ quota, open }: HomeProps) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const main = quota.pools.main.daily ?? quota.pools.main;
	const remaining = quota.pools.main.remaining;
	const reserved = remaining > 0 && remaining <= (quota.overflow?.background?.floor ?? 0);
	const controls = (navigate: (page: string) => void) => (
		<>
			<ListGroup>
				{!quota.membership?.plans.length && (
					<ListRow
						title={t("me.quota.cards")}
						trailing={t("me.quota.cardCount", { amount: quota.resetCards.items.length })}
						chevron
						onClick={() => navigate("cards")}
					/>
				)}
				<InviteRow open={() => navigate("invite")} />
			</ListGroup>
			{!quota.membership?.wallet && quota.resetCards.autoReset && <AutoReset settings={quota.resetCards.autoReset} />}
			<ListGroup>
				<ListRow title={t("me.quota.history")} chevron onClick={() => navigate("history")} />
				{!quota.membership?.wallet && <ListRow title={t("me.quota.rules")} chevron onClick={() => navigate("rules")} />}
			</ListGroup>
		</>
	);
	if (quota.membership?.wallet && quota.membership.plans.length) return <PointsHome quota={quota} open={open} />;
	if (quota.membership?.plans.length) {
		return (
			<QuotaMembership onOpen={open} quota={quota} catalog={quota.membership} reserved={reserved}>
				{controls}
			</QuotaMembership>
		);
	}
	return (
		<div className="mx-auto flex w-full max-w-[36rem] flex-col gap-[var(--spacing-5)]">
			<div className="flex flex-col gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-5)]">
				<span className="text-body">
					{t(reserved && main.remaining > 0 ? "me.quota.reservedLeft" : "me.quota.todayLeft")}
				</span>
				<strong className="text-display font-semibold tabular-nums">
					{share(main.remaining, main.granted, locale)}
				</strong>
				<PoolMeter pool="main" percent={remainingPercent(main)} large />
				<span className="text-caption text-[var(--color-text-secondary)]">{resetLabel(quota, locale, t)}</span>
				{main.remaining <= 0 && quota.pools.main.remaining > 0 ? (
					<span className="text-caption">{t("me.quota.usingExtra")}</span>
				) : null}
			</div>
			{controls(open)}
		</div>
	);
}

export function DailyRules({ quota }: { quota: DailyQuota }) {
	const { t, i18n } = useTranslation();
	const daily = quota.pools.main.daily;
	const floor = quota.overflow?.background?.floor;
	if (quota.membership?.wallet)
		return (
			<p>
				{t("me.quota.membership.planHint")} {t("me.quota.membership.background")}
			</p>
		);
	return (
		<ListGroup>
			{!quota.membership?.wallet && daily && daily.extraRemaining > 0 ? (
				<ListValue
					title={t("me.quota.extraName")}
					value={t("me.quota.factor", {
						amount: extraMultiple(daily.extraRemaining, daily.granted, i18n.resolvedLanguage ?? i18n.language),
					})}
				/>
			) : null}
			{[
				t("me.quota.dailyRule"),
				...(daily && floor && floor > 0
					? [t("me.quota.reserveRule", { floor: share(floor, daily.granted, i18n.resolvedLanguage ?? i18n.language) })]
					: []),
				t("me.quota.weeklyRule"),
				t("me.quota.cardRule", { limit: quota.resetCards.dailyLimit, capacity: quota.resetCards.capacity }),
				t("me.quota.ownRule"),
			].map((text) => (
				<li key={text} className="px-[var(--spacing-4)] py-[var(--spacing-3)] text-body">
					{text}
				</li>
			))}
		</ListGroup>
	);
}

function CardEstimate({ quota, points }: { quota: DailyQuota; points: number }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const day = quota.membership?.wallet?.daily;
	if (!day || day.resetsAt !== quota.cycle.resetsAt || day.remaining < 0 || !(day.granted > day.remaining))
		return t("me.quota.membership.freeCard", { points: formatPoints(points, locale) });
	const restored = Math.min(points, day.granted - day.remaining);

	return t(restored < points ? "me.quota.membership.partialRestore" : "me.quota.membership.fullRestore", {
		amount: formatPoints(restored, locale),
		unused: formatPoints(points - restored, locale),
	});
}
function ResetButton({ quota, onRedeemed }: { quota: DailyQuota; onRedeemed?: (() => void) | undefined }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const mutation = useResetQuota();
	const [selected, setSelected] = useState<{ cardId: string; expectedResetsAt: string } | null>(null);
	const first = quota.resetCards.items[0];
	const label = t("me.quota.useCard");
	const daily = quota.pools.main.daily;
	const valid =
		quota.resetCards.canUse && first && daily && (quota.membership?.wallet || daily.remaining < daily.granted);
	function redeem(selection = selected) {
		if (
			!valid ||
			!selection ||
			selection.cardId !== first.id ||
			selection.expectedResetsAt !== quota.cycle.resetsAt ||
			mutation.isPending ||
			Date.parse(first.expiresAt) <= Date.now() ||
			Date.parse(quota.cycle.resetsAt) <= Date.now()
		) {
			setSelected(null);
			return;
		}
		mutation.mutate(selection, {
			onSuccess: () => {
				onRedeemed?.();
				setSelected(null);
			},
			onError: () => setSelected(null),
		});
	}
	return (
		<>
			{valid && onRedeemed && (
				<p className="text-body" role="status">
					{first.points ? <CardEstimate quota={quota} points={first.points} /> : t("me.quota.membership.oldCard")}
				</p>
			)}
			{valid ? (
				<Button
					variant={daily.extraRemaining > 0 ? "secondary" : "primary"}
					size="md"
					loading={mutation.isPending}
					onClick={() => {
						mutation.reset();
						const request = { cardId: first.id, expectedResetsAt: quota.cycle.resetsAt };
						if (onRedeemed) redeem(request);
						else setSelected(request);
					}}
				>
					{label}
				</Button>
			) : null}
			{mutation.isError ? (
				<span role="alert" className="text-caption text-[var(--color-danger)]">
					{t("me.quota.resetFailed")}
				</span>
			) : null}
			{selected ? (
				<ConfirmDialog
					open
					title={t("me.quota.confirmReset")}
					body={
						quota.membership?.wallet ? (
							first?.points ? (
								<CardEstimate quota={quota} points={first.points} />
							) : (
								t("me.quota.membership.oldCard")
							)
						) : daily ? (
							<>
								{t("me.quota.resetEffect", { amount: share(daily.remaining, daily.granted, locale) })}
								{daily.extraRemaining > 0 ? (
									<p className="mt-[var(--spacing-2)]">
										{t("me.quota.reserveWarning", {
											amount: extraMultiple(daily.extraRemaining, daily.granted, locale),
										})}
									</p>
								) : null}
							</>
						) : null
					}
					confirmLabel={label}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					onCancel={() => setSelected(null)}
					onConfirm={() => redeem()}
					tone="primary"
					busy={mutation.isPending}
				/>
			) : null}
		</>
	);
}

export function CardsPage({ quota, open, onRedeemed }: HomeProps & { onRedeemed?: () => void }) {
	const { t, i18n } = useTranslation();
	const { items, dailyLimit, usedToday, canUse } = quota.resetCards;
	const wallet = quota.membership?.wallet;
	const daily = quota.pools.main.daily;
	const details = (
		<>
			{" "}
			{items.length ? (
				<ListGroup title={t("me.quota.available", { amount: items.length })}>
					{items.map((card) => (
						<li className="px-[var(--spacing-4)] py-[var(--spacing-3)]" key={card.id}>
							<p className="text-body">
								{t(`me.quota.sources.${card.source}`)}
								{card.points && wallet ? (
									<>
										{" "}
										·{" "}
										{t("me.quota.membership.cardValue", {
											points: formatPoints(card.points, i18n.resolvedLanguage ?? i18n.language),
										})}
									</>
								) : null}
							</p>
							<time dateTime={card.expiresAt} className="text-caption text-[var(--color-text-secondary)]">
								{t("me.quota.expires", { date: cycleTime(card.expiresAt, i18n.resolvedLanguage ?? i18n.language) })}
							</time>
						</li>
					))}
				</ListGroup>
			) : null}
		</>
	);
	const first = items[0];
	const status =
		usedToday >= dailyLimit
			? t("me.quota.limitToday", { limit: dailyLimit })
			: !items.length
				? t("me.quota.noCards")
				: !canUse
					? t("me.quota.full")
					: t("me.quota.useLeft", { amount: Math.min(items.length, dailyLimit - usedToday) });
	return (
		<div className="mx-auto flex w-full max-w-[36rem] flex-col gap-[var(--spacing-4)]">
			{!quota.membership?.wallet && daily && daily.extraRemaining > 0 ? (
				<p className="text-caption text-[var(--color-text-secondary)]">
					{t("me.quota.reserveWarning", {
						amount: extraMultiple(daily.extraRemaining, daily.granted, i18n.resolvedLanguage ?? i18n.language),
					})}
				</p>
			) : null}
			{wallet && (
				<p className="text-caption text-[var(--color-text-secondary)]">
					{t("me.quota.membership.cardRule", { limit: dailyLimit })}
				</p>
			)}
			{onRedeemed ? (
				<>
					<div className="wallet-ticket">
						<WalletCards aria-hidden size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} />
						<div>
							<strong>{t("me.quota.available", { amount: items.length })}</strong>
							{first?.points && (
								<small>
									{t("me.quota.membership.cardValue", {
										points: formatPoints(first.points, i18n.resolvedLanguage ?? i18n.language),
									})}
								</small>
							)}
						</div>
						<small role="status">{status}</small>
					</div>
					<ResetButton quota={quota} onRedeemed={onRedeemed} />
					{first && (
						<details>
							<summary className="text-caption cursor-pointer">{t("me.quota.membership.cards")}</summary>
							{details}
						</details>
					)}
				</>
			) : (
				<>
					{details}
					<ResetButton quota={quota} />
					<p role="status" className="text-center text-caption text-[var(--color-text-secondary)]">
						{status}
					</p>
				</>
			)}
			{wallet && quota.resetCards.autoReset && <AutoReset settings={quota.resetCards.autoReset} limit={dailyLimit} />}
			<ListGroup>
				<InviteRow open={() => open("invite")} />
			</ListGroup>
		</div>
	);
}
