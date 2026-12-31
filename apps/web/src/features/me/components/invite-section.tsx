import { Button, cn } from "@yonder/ui-components";
import { useInvite, useMe } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronRight, Copy, UserRoundPlus } from "lucide-react";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import { ShareGlyph } from "../../shared/action-glyphs.ts";
import { SettingsFrame } from "../views/settings-frame.tsx";
import { referralLabel } from "./invite-reward.ts";
import "./invite.css";
import { canShareNatively, shareNatively } from "../../../lib/external-share.ts";
import { InviteShareCard } from "./invite-share-card.tsx";
import { formatExact, formatQuota } from "./quota-chart.tsx";

export function InviteSection({ people = false }: { people?: boolean } = {}) {
	const { t, i18n } = useTranslation();
	const invite = useInvite();
	const me = useMe();
	const { mode } = useShellChrome();
	const [copied, setCopied] = useState<"code" | "link" | null>(null);
	const [failure, setFailure] = useState<"copy" | "share" | null>(null);
	const [rules, setRules] = useState(false);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	if (!invite.data?.rewardRule) {
		const pending =
			invite.isError || invite.data ? (
				<Button variant="link" onClick={() => void invite.refetch()}>
					{t("app.retry")}
				</Button>
			) : (
				<p role="status">{t("app.loading")}</p>
			);
		return people ? (
			pending
		) : (
			<SettingsFrame section="invite" title={t("inviteExperience.title")}>
				{pending}
			</SettingsFrame>
		);
	}
	const { code, link, stats, rewardRule, activation, cardRewards, pointRewards } = invite.data;
	const name = me.data?.member.displayName ?? "Yonder";
	const remaining = rewardRule.maxInvites === null ? null : Math.max(0, rewardRule.maxInvites - stats.invitedCount);
	const full = activation?.remaining === 0;
	const preview = import.meta.env.VITE_YONDER_PREVIEW === "1";
	const nativeShare = (preview || people) && canShareNatively();
	const zh = i18n.language.startsWith("zh");
	const join = people
		? t("people.inviteInstructions")
		: zh
			? "在已配对的「Yonder 体验」里新建体验号，填入邀请码。已登录可在设置的开发者选项中选「重置为新用户」。"
			: "On a paired Yonder Preview device, enter the code when creating an account. If signed in, use Settings → Developer options → Start as a new user.";
	const shareText = preview
		? zh
			? `邀请码 ${code}。
${join}`
			: `Invitation code ${code}.
${join}`
		: t("inviteExperience.shareText", { name, code });
	const noRewards =
		!pointRewards &&
		cardRewards &&
		(cardRewards.capacityReached || cardRewards.earnedThisMonth >= cardRewards.monthlyLimit);
	const status = pointRewards
		? full
			? t("me.quota.inviteClosed")
			: referralLabel(t, pointRewards)
		: cardRewards
			? full
				? t("me.quota.inviteClosed")
				: activation
					? t("me.quota.inviteRemaining", { amount: activation.remaining })
					: null
			: full
				? t("inviteExperience.activationFull", { limit: activation.limit })
				: remaining === 0
					? t("inviteExperience.limitReached")
					: activation
						? t("inviteExperience.activationRemaining", { remaining: formatExact(activation.remaining, locale) })
						: null;
	async function copy(value: string, what: "code" | "link") {
		setCopied(null);
		setFailure(null);
		if (await copyText(value, { fallback: true })) setCopied(what);
		else setFailure("copy");
	}
	async function shareCode() {
		if (!canShareNatively()) return copy(shareText, "link");
		setFailure(null);
		try {
			await shareNatively({ text: shareText });
		} catch {
			setFailure("share");
		}
	}
	const statsView = (
		<div className="invite-stats">
			<Trans
				i18nKey="inviteExperience.joined"
				values={{ amount: formatExact(stats.invitedCount, locale) }}
				components={{ value: <b /> }}
			/>
			{pointRewards ? (
				<> · {t("me.quota.membership.earnedCount", { amount: pointRewards.earnedThisMonth })}</>
			) : (
				(cardRewards || rewardRule.inviterGets > 0 || stats.grantedTotal > 0) && (
					<>
						{"　·　"}
						<Trans
							i18nKey={cardRewards ? "inviteExperience.cards" : "inviteExperience.received"}
							values={{ amount: cardRewards ? cardRewards.earned : formatQuota(stats.grantedTotal, locale) }}
							components={{ value: <b /> }}
						/>
					</>
				)
			)}
			{status && <p className="mt-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]">{status}</p>}
			{noRewards && !full && (
				<p className="text-caption">{t(cardRewards.capacityReached ? "me.quota.inviteFull" : "me.quota.inviteCap")}</p>
			)}
		</div>
	);
	const codeInvite = (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			{people
				? full && (
						<p role="status" className="text-body">
							{t("inviteExperience.full")}
						</p>
					)
				: statsView}
			<div
				className={cn(
					"flex flex-wrap items-center justify-between gap-[var(--spacing-2)] py-[var(--spacing-2)]",
					!people &&
						"rounded-[var(--radius-control)] bg-[var(--color-bg-base)] ps-[var(--spacing-4)] pe-[var(--spacing-2)]",
				)}
			>
				<span className="flex min-w-0 flex-auto flex-col">
					<span className="text-micro text-[var(--color-text-secondary)]">{t("me.invite.code")}</span>
					<span
						data-selectable
						className="wrap-anywhere font-mono text-h3 font-semibold tracking-[0.08em] text-[var(--color-text-primary)]"
					>
						{code}
					</span>
				</span>
				<Button
					size="sm"
					disabled={full}
					onClick={() => void copy(code, "code")}
					pill={!people}
					className="whitespace-nowrap"
				>
					<Copy size={ICON_SIZE.sm} aria-hidden="true" />
					{copied === "code" ? t("app.copied") : t("inviteExperience.copyCode")}
				</Button>
			</div>
			<p className={cn("text-caption text-[var(--color-text-secondary)]", people && "mb-[var(--spacing-3)]")}>{join}</p>
			<Button disabled={full} onClick={() => void shareCode()} pill={!people} variant="primary">
				{nativeShare ? <ShareGlyph size={ICON_SIZE.md} aria-hidden /> : <Copy size={ICON_SIZE.md} aria-hidden />}
				{nativeShare
					? t("inviteExperience.shareNow")
					: copied === "link"
						? t("app.copied")
						: zh
							? "复制邀请说明"
							: "Copy instructions"}
			</Button>
		</div>
	);
	const feedback = failure && (
		<p role="alert" className="text-caption text-[var(--color-danger)]">
			{t(failure === "copy" ? "me.invite.copyFailed" : "inviteExperience.shareFailed")}
		</p>
	);
	if (people) {
		return (
			<div className="mx-auto w-full min-w-0 max-w-[var(--width-sheet)]">
				{codeInvite}
				{feedback}
			</div>
		);
	}
	return (
		<SettingsFrame
			section="invite"
			title={t("inviteExperience.title")}
			action={
				<button className="invite-rules" type="button" onClick={() => setRules(true)}>
					{t("inviteExperience.rules")}
				</button>
			}
		>
			<div className="invite-body">
				{preview ? (
					codeInvite
				) : (
					<InviteShareCard
						key={link}
						name={name}
						code={code}
						link={link}
						shareText={shareText}
						copied={copied}
						full={full}
						onCopy={(what) => void copy(what === "code" ? code : link, what)}
					>
						{statsView}
					</InviteShareCard>
				)}
				{feedback}
			</div>
			<Overlay
				open={rules}
				onClose={() => setRules(false)}
				title={t("inviteExperience.rules")}
				mode={mode}
				closeLabel={t("app.close")}
			>
				<div className="flex flex-col gap-[var(--spacing-5)] p-[var(--spacing-6)] text-body text-[var(--color-text-primary)]">
					<p>{preview ? join : t("inviteExperience.ruleJoin")}</p>
					{pointRewards ? (
						<p>
							{t(pointRewards.kind ? "me.quota.membership.rewardRules" : "me.quota.membership.rewardRule", {
								points: pointRewards.points,
								limit: pointRewards.monthlyLimit,
							})}
						</p>
					) : cardRewards ? (
						<>
							<p>{t("me.quota.cardHeadline")}</p>
							<p>{t("me.quota.rewardCondition")}</p>
							<p>{t("me.quota.inviteRules", { limit: cardRewards.monthlyLimit })}</p>
						</>
					) : (
						<>
							{activation ? <p>{t("inviteExperience.ruleActivation", { limit: activation.limit })}</p> : null}
							<p>
								{t("inviteExperience.ruleReward", {
									newUserGets: formatExact(rewardRule.newUserGets, locale),
									inviterGets: formatExact(rewardRule.inviterGets, locale),
								})}
							</p>
							{activation ? null : (
								<p>
									{remaining === null
										? t("inviteExperience.ruleUnlimited")
										: t("inviteExperience.ruleLimit", { count: rewardRule.maxInvites })}
								</p>
							)}
						</>
					)}
					{!preview ? (
						<>
							<p>{t("inviteExperience.ruleExisting")}</p>
							<p className="break-all text-caption text-[var(--color-text-secondary)]">{link}</p>
						</>
					) : null}
				</div>
			</Overlay>
		</SettingsFrame>
	);
}
function openReward(data: ReturnType<typeof useInvite>["data"], locale: string): string | null {
	const rule = data?.rewardRule;
	if (data?.pointRewards || data?.cardRewards || !rule || rule.inviterGets <= 0 || data.activation?.remaining === 0)
		return null;
	const { maxInvites } = rule;
	if (maxInvites !== null && data.stats.invitedCount >= maxInvites) return null;
	return formatQuota(rule.inviterGets, locale);
}
export function InviteEntry({ current, onOpen }: { current: boolean; onOpen: () => void }) {
	const { t, i18n } = useTranslation();
	const { data } = useInvite();
	const { mode } = useShellChrome();
	const reward = openReward(data, i18n.resolvedLanguage ?? i18n.language);
	const cards = data?.cardRewards;
	const caption =
		data?.activation?.remaining === 0
			? t(cards ? "me.quota.inviteClosed" : "inviteExperience.full")
			: data?.pointRewards
				? referralLabel(t, data.pointRewards, "entry")
				: cards
					? cards.capacityReached
						? t("me.quota.inviteFull")
						: cards.earnedThisMonth >= cards.monthlyLimit
							? t("me.quota.inviteCap")
							: t("me.quota.cardHeadline")
					: reward
						? t("inviteExperience.entryReward", { amount: reward })
						: null;
	return (
		<button type="button" aria-current={current ? "page" : undefined} className="invite-entry" onClick={onOpen}>
			<UserRoundPlus
				strokeWidth={ICON_STROKE.normal}
				className={cn(
					"shrink-0",
					mode === "mobile" ? "size-[var(--icon-md)]" : "size-[var(--icon-sm)] text-[var(--color-text-secondary)]",
				)}
				aria-hidden
			/>
			<span className="flex min-w-0 flex-col gap-[var(--spacing-1)] text-body font-semibold">
				{t("inviteExperience.title")}
				{caption && <span className="text-caption font-medium text-[var(--color-accent-text)]">{caption}</span>}
			</span>
			<ChevronRight
				aria-hidden
				className="ms-auto shrink-0 text-[var(--color-text-tertiary)]"
				size={ICON_SIZE.sm}
				strokeWidth={ICON_STROKE.normal}
			/>
		</button>
	);
}

/** The desktop rail's way into the invitation page, right above settings; the badge is the reward. */
export function InviteRailButton({ section, onOpen }: { section: string | null; onOpen: (path: string) => void }) {
	const { t, i18n } = useTranslation();
	const current = section === "invite";
	const reward = openReward(useInvite().data, i18n.resolvedLanguage ?? i18n.language);
	const label = reward ? t("inviteExperience.railLabel", { amount: reward }) : t("inviteExperience.title");
	return (
		<button
			type="button"
			onClick={() => onOpen("/me/invite")}
			aria-label={label}
			title={label}
			aria-current={current ? "page" : undefined}
			className={cn(
				"relative flex size-[var(--control-md)] items-center justify-center rounded-[var(--radius-control)] transition-colors",
				current
					? "bg-[var(--color-bg-selected)] text-[var(--color-text-primary)]"
					: "text-[var(--color-text-tertiary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]",
			)}
		>
			<UserRoundPlus strokeWidth={ICON_STROKE.normal} className="size-[var(--icon-md)]" aria-hidden />
			{reward ? (
				<span
					aria-hidden="true"
					className="absolute -end-[var(--spacing-3)] -top-[var(--spacing-1)] rounded-[var(--radius-full)] bg-[var(--color-warning)] px-[var(--spacing-1)] text-[length:var(--text-micro)] font-semibold leading-[1.45] tabular-nums text-[var(--color-on-accent)] shadow-[var(--shadow-xs)]"
				>
					+{reward}
				</span>
			) : null}
		</button>
	);
}
