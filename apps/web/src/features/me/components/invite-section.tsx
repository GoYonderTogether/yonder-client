import { Button, cn } from "@yonder/ui-components";
import { useInvite, useMe } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Check, Copy, Gift, Share2, UserRoundPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { copyText } from "../../../lib/clipboard.ts";
import { InviteLifeIllustration } from "./invite-life-illustration.tsx";
import { canShareNatively, InviteShareCard, shareNatively } from "./invite-share-card.tsx";
import { formatExact, formatQuota } from "./quota-chart.tsx";

/** Without a server limit the track still needs a length; five matches the personal invite limit. */
const DEFAULT_SPOTS = 5;

/**
 * The whole page fits one screen: side by side in a wide, short desktop pane, stacked on a phone,
 * with the illustration as the part that gives way to height.
 */
export function InviteSection() {
	const { t, i18n } = useTranslation();
	const invite = useInvite();
	const me = useMe();
	const { mode } = useShellChrome();
	const [copied, setCopied] = useState<"code" | "link" | null>(null);
	const [failure, setFailure] = useState<"copy" | "share" | null>(null);
	const [dialog, setDialog] = useState<"rules" | "card" | null>(null);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	if (!invite.data) {
		return invite.isError ? (
			<Button variant="link" onClick={() => void invite.refetch()}>
				{t("app.retry")}
			</Button>
		) : (
			<p role="status">{t("app.loading")}</p>
		);
	}
	const { code, link, stats, rewardRule, activation, cardRewards } = invite.data;
	const name = me.data?.member.displayName ?? "Yonder";
	const remaining = rewardRule.maxInvites === null ? null : Math.max(0, rewardRule.maxInvites - stats.invitedCount);
	const full = activation?.remaining === 0;
	const spots = activation?.limit ?? rewardRule.maxInvites ?? DEFAULT_SPOTS;
	const joined = Math.min(stats.invitedCount, spots);
	const preview = import.meta.env.VITE_YONDER_PREVIEW === "1";
	const zh = i18n.language.startsWith("zh");
	const join = zh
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
		cardRewards && (cardRewards.capacityReached || cardRewards.earnedThisMonth >= cardRewards.monthlyLimit);
	const status = cardRewards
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
	async function share() {
		if (preview) {
			if (!canShareNatively()) {
				await copy(shareText, "link");
				return;
			}
			setFailure(null);
			try {
				await shareNatively({ text: shareText });
			} catch {
				setFailure("share");
			}
			return;
		}
		setFailure(null);
		setDialog("card");
	}
	return (
		<>
			<div className="mx-auto w-full min-w-0 max-w-[30rem]">
				<section className="relative flex flex-col gap-[var(--spacing-5)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] px-[var(--spacing-5)] pb-[var(--spacing-6)] pt-[var(--spacing-5)]">
					<div className="absolute end-[var(--spacing-3)] top-[var(--spacing-3)] z-10">
						<Button size="sm" variant="ghost" onClick={() => setDialog("rules")} pill className="whitespace-nowrap">
							{t("inviteExperience.rules")}
						</Button>
					</div>
					<div className="flex min-w-0 flex-col items-center gap-[var(--spacing-2)] pt-[var(--spacing-5)] text-center">
						{cardRewards ? (
							<>
								<h2 className="mt-[var(--spacing-3)] text-h2 font-semibold">
									{noRewards ? t("inviteExperience.title") : t("me.quota.cardHeadline")}
								</h2>
								<p className="text-body text-[var(--color-text-secondary)]">
									{noRewards
										? t(cardRewards.capacityReached ? "me.quota.inviteFull" : "me.quota.inviteCap")
										: t("me.quota.rewardCondition")}
								</p>
							</>
						) : (
							<>
								<div
									className="mb-[var(--spacing-1)] h-[clamp(calc(var(--spacing-16)*1.4),18dvh,calc(var(--spacing-16)*2.6))] w-full max-w-[calc(var(--spacing-16)*4.5)]"
									aria-hidden="true"
								>
									<InviteLifeIllustration />
								</div>
								<h2 className="max-w-full break-words text-h1 font-semibold wrap-anywhere text-[var(--color-text-primary)]">
									<span className="text-[var(--color-accent-text)]">{name}</span> {t("inviteExperience.headline")}
									<br />
									{t("inviteExperience.together")}
								</h2>
								<p className="text-caption text-[var(--color-text-secondary)]">{t("inviteExperience.subtitle")}</p>
							</>
						)}
					</div>
					<div className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
						{!cardRewards && (status || stats.grantedTotal > 0 || rewardRule.inviterGets > 0) && (
							<div className="flex flex-col items-center gap-[var(--spacing-1)] text-center">
								<p className="text-body font-medium text-[var(--color-text-primary)]">
									{cardRewards
										? status
										: t("inviteExperience.received", { amount: formatQuota(stats.grantedTotal, locale) })}
								</p>
								{status ? (
									<p className="text-caption text-[var(--color-text-secondary)]">{status}</p>
								) : null}
							</div>
						)}
						{cardRewards ? (
							<p className="text-center text-caption text-[var(--color-text-secondary)]">
								{t("me.quota.inviteStats", { joined: stats.invitedCount, earned: cardRewards.earned })}
								{status ? ` · ${status}` : ""}
							</p>
						) : null}
						{!cardRewards && rewardRule.inviterGets > 0 && (
							<InviteTrack spots={spots} joined={joined} reward={formatQuota(rewardRule.inviterGets, locale)} />
						)}
						{preview ? (
							<>
								<div className="flex flex-wrap items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control)] bg-[var(--color-bg-base)] py-[var(--spacing-2)] ps-[var(--spacing-4)] pe-[var(--spacing-2)]">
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
										pill
										className="whitespace-nowrap"
									>
										<Copy aria-hidden="true" />
										{copied === "code" ? t("app.copied") : t("inviteExperience.copyCode")}
									</Button>
								</div>
								<p className="text-caption text-[var(--color-text-secondary)]">{join}</p>
							</>
						) : null}
						<div className="flex flex-col gap-[var(--spacing-2)] pt-[var(--spacing-1)]">
							<Button
								disabled={full}
								variant="primary"
								size="lg"
								onClick={() => void share()}
								pill
								className="w-full whitespace-nowrap"
							>
								<Share2 aria-hidden="true" />
								{preview && !canShareNatively()
									? copied === "link"
										? t("app.copied")
										: zh
											? "复制邀请说明"
											: "Copy instructions"
									: t("inviteExperience.shareNow")}
							</Button>
							{!preview ? (
								<Button
									disabled={full}
									size="lg"
									onClick={() => void copy(link, "link")}
									pill
									className="w-full whitespace-nowrap !bg-[var(--color-bg-base)] enabled:hover:!bg-[var(--color-bg-hover)]"
								>
									<Copy aria-hidden="true" />
									{copied === "link" ? t("app.copied") : t("inviteExperience.copyLink")}
								</Button>
							) : null}
						</div>
						{copied ? (
							<span role="status" className="sr-only">
								{t("app.copied")}
							</span>
						) : null}
						{failure && dialog !== "card" ? (
							<p role="alert" className="text-center text-caption text-[var(--color-danger)]">
								{t(failure === "copy" ? "me.invite.copyFailed" : "inviteExperience.shareFailed")}
							</p>
						) : null}
					</div>
				</section>
			</div>
			<Overlay
				open={dialog === "rules"}
				onClose={() => setDialog(null)}
				title={t("inviteExperience.rules")}
				mode={mode}
				closeLabel={t("app.close")}
			>
				<div className="flex flex-col gap-[var(--spacing-5)] p-[var(--spacing-6)] text-body text-[var(--color-text-primary)]">
					<p>{preview ? join : t("inviteExperience.ruleJoin")}</p>
					{cardRewards ? (
						<>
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
							<div className="flex items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control)] bg-[var(--color-bg-base)] px-[var(--spacing-3)] py-[var(--spacing-2)]">
								<span className="flex min-w-0 flex-col">
									<span className="text-micro text-[var(--color-text-secondary)]">{t("me.invite.code")}</span>
									<span data-selectable className="font-mono text-body font-semibold tracking-[0.06em]">
										{code}
									</span>
								</span>
								<Button size="sm" onClick={() => void copy(code, "code")} pill className="whitespace-nowrap">
									<Copy aria-hidden="true" />
									{copied === "code" ? t("app.copied") : t("inviteExperience.copyCode")}
								</Button>
							</div>
							<p className="break-all text-caption text-[var(--color-text-secondary)]">{link}</p>
						</>
					) : null}
				</div>
			</Overlay>
			{!preview && dialog === "card" && !full ? (
				<InviteShareCard
					name={name}
					code={code}
					link={link}
					shareText={shareText}
					onClose={() => setDialog(null)}
					onCopy={() => void copy(link, "link")}
					copied={copied === "link"}
				/>
			) : null}
			{failure === "copy" && dialog === "card" ? (
				<p
					role="alert"
					className="fixed bottom-[var(--spacing-4)] start-[var(--spacing-4)] z-50 rounded-[var(--radius-control)] bg-[var(--color-bg-surface)] p-[var(--spacing-3)] text-caption text-[var(--color-danger)]"
				>
					{t("me.invite.copyFailed")}
				</p>
			) : null}
		</>
	);
}

const TRACK_LINE = "h-[2px] flex-1 rounded-full";

function InviteTrack({ spots, joined, reward }: { spots: number; joined: number; reward: string }) {
	const { t } = useTranslation();
	const filled = Math.min(joined, spots);
	return (
		<ol aria-label={t("inviteExperience.track")} className="flex w-full">
			{Array.from({ length: spots }, (_, index) => {
				const done = index < filled;
				return (
					<li
						// biome-ignore lint/suspicious/noArrayIndexKey: spots are positions, not records
						key={index}
						aria-label={t(done ? "inviteExperience.nodeJoined" : "inviteExperience.nodeOpen", {
							index: index + 1,
							amount: reward,
						})}
						className="flex min-w-0 flex-1 flex-col items-center gap-[var(--spacing-1)]"
					>
						<span
							aria-hidden="true"
							className={cn(
								"text-micro font-medium tabular-nums",
								done ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]",
							)}
						>
							+{reward}
						</span>
						<span aria-hidden="true" className="flex w-full items-center">
							<span
								className={cn(
									TRACK_LINE,
									index === 0 && "invisible",
									done ? "bg-[var(--color-accent)]" : "bg-[var(--color-border)]",
								)}
							/>
							<span
								className={cn(
									"flex size-[var(--control-sm)] shrink-0 items-center justify-center rounded-full",
									done
										? "bg-[var(--color-accent)] text-[var(--color-on-accent)]"
										: "border border-dashed border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] text-[var(--color-text-tertiary)]",
								)}
							>
								{done ? (
									<Check className="size-[var(--icon-sm)]" strokeWidth="var(--icon-stroke-selected)" />
								) : (
									<UserRoundPlus className="size-[var(--icon-sm)]" />
								)}
							</span>
							<span
								className={cn(
									TRACK_LINE,
									index === spots - 1 && "invisible",
									index + 1 < filled ? "bg-[var(--color-accent)]" : "bg-[var(--color-border)]",
								)}
							/>
						</span>
					</li>
				);
			})}
		</ol>
	);
}

function useOpenReward(): string | null {
	const { i18n } = useTranslation();
	const { data } = useInvite();
	const rule = data?.rewardRule;
	if (data?.cardRewards || !rule || rule.inviterGets <= 0 || data.activation?.remaining === 0) return null;
	const { maxInvites } = rule;
	if (maxInvites !== null && data.stats.invitedCount >= maxInvites) return null;
	return formatQuota(rule.inviterGets, i18n.resolvedLanguage ?? i18n.language);
}

/** The desktop rail's way into the invitation page, right above settings; the badge is the reward. */
export function InviteRailButton({ section, onOpen }: { section: string | null; onOpen: (path: string) => void }) {
	const { t } = useTranslation();
	const current = section === "invite";
	const reward = useOpenReward();
	const label = reward ? t("inviteExperience.railLabel", { amount: reward }) : t("inviteExperience.title");
	return (
		<button
			type="button"
			onClick={() => onOpen("/me/invite")}
			aria-label={label}
			title={label}
			aria-current={current ? "page" : undefined}
			className={cn(
				"relative flex size-[var(--control-md)] items-center justify-center rounded-[var(--radius-control)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]",
				current
					? "bg-[var(--color-bg-selected)] text-[var(--color-text-primary)]"
					: "text-[var(--color-text-tertiary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-secondary)]",
			)}
		>
			<Gift className="size-[var(--icon-md)]" aria-hidden="true" />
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
