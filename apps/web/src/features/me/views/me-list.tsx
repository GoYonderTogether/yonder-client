import { Avatar, Button, cn } from "@yonder/ui-components";
import { useMe, useQuota } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronRight, Gauge, Info, type LucideIcon } from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useCheckoutMode } from "../../../lib/payment-providers.ts";
import { InviteEntry } from "../components/invite-section.tsx";
import { dailyQuota } from "../components/quota-daily.tsx";
import {
	availablePoints,
	checkoutAvailable,
	refillTime,
	summaryValue,
	walletDaily,
} from "../components/quota-wallet.tsx";
import { ME_GROUPS, sectionLabelKey } from "./sections.tsx";
import "./me-list.css";

const PreviewAccounts =
	import.meta.env.VITE_YONDER_PREVIEW === "1" ? lazy(() => import("../../preview/accounts.tsx")) : null;

const ROW =
	"flex w-full items-center gap-[var(--spacing-3)] py-[var(--spacing-1)] text-start text-body text-[var(--color-text-primary)] focus-visible:outline-2";

export interface MeListProps {
	/** The section open on the right on desktop; highlighted in the list. */
	current: string | null;
	page?: string | undefined;
	onOpen: (section: string) => void;
}

export function MeList({ current, page, onOpen }: MeListProps) {
	const { t } = useTranslation();
	const person = useMe().data?.member;
	const { mode } = useShellChrome();
	const mobile = mode === "mobile";
	const walletOpen = mode === "wide" && current === "quota" && !page;
	const name = person?.displayName ?? t("app.loading");
	function row(id: string, label: string, Icon: LucideIcon | null) {
		return (
			<button
				type="button"
				aria-current={current === id ? "page" : undefined}
				aria-label={id === "profile" ? label : undefined}
				className={cn(
					ROW,
					mobile
						? "min-h-[max(var(--hit-target),var(--row-height))] px-[var(--spacing-4)]"
						: "min-h-[var(--control-sm)] rounded-[var(--radius-control-sm)] px-[var(--spacing-3)]",
					current === id ? "bg-[var(--color-bg-selected)]" : "hover:bg-[var(--color-bg-hover)]",
				)}
				onClick={() => onOpen(id)}
			>
				{id === "profile" ? (
					<>
						<Avatar
							memberId={person?.id}
							name={name}
							src={person?.avatarUrl}
							color={person?.avatarColor}
							size={mobile ? 36 : 32}
						/>
						<span className="min-w-0 flex-1 truncate font-medium">{name}</span>
						<span className="shrink-0 text-caption text-[var(--color-text-secondary)]">{label}</span>
					</>
				) : (
					<>
						{Icon && (
							<Icon
								aria-hidden="true"
								strokeWidth={ICON_STROKE.normal}
								className={cn(
									"shrink-0",
									mobile ? "size-[var(--icon-md)]" : "size-[var(--icon-sm)] text-[var(--color-text-secondary)]",
								)}
							/>
						)}
						<span className="min-w-0 flex-1">{label}</span>
					</>
				)}
				{mobile && (
					<ChevronRight
						aria-hidden="true"
						strokeWidth={ICON_STROKE.normal}
						className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-tertiary)]"
					/>
				)}
			</button>
		);
	}

	return (
		<ListFrame title={t("nav.settings")}>
			<nav
				aria-label={t("me.title")}
				className={cn(
					"flex flex-col",
					mobile ? "me-phone-list gap-[var(--spacing-5)] pt-[var(--spacing-2)]" : "gap-[var(--spacing-3)]",
				)}
			>
				{ME_GROUPS.map((group) => (
					<section key={group.id}>
						<h2 className="px-[var(--spacing-3)] pb-[var(--spacing-1)] text-caption font-medium text-[var(--color-text-tertiary)]">
							{t(`me.groups.${group.id}`)}
						</h2>
						<ul>
							{group.sections
								.filter((section) => section.id !== "invite" && section.id !== "quota")
								.map((section) => (
									<li key={section.id}>
										{row(section.id, t(sectionLabelKey(section)), "icon" in section ? section.icon : null)}
									</li>
								))}
						</ul>
						{group.id === "account" && (
							<>
								<InviteEntry current={current === "invite"} onOpen={() => onOpen("invite")} />
								<SettingsQuota
									current={current === "quota"}
									walletOpen={walletOpen}
									mobile={mobile}
									onOpen={onOpen}
									fallback={row("quota", t("me.quota.membership.usageAndCredits"), Gauge)}
								/>
							</>
						)}
					</section>
				))}
				{row("about", t("me.sections.about"), Info)}
				{PreviewAccounts && (
					<Suspense fallback={null}>
						<PreviewAccounts settings />
					</Suspense>
				)}
			</nav>
		</ListFrame>
	);
}

function SettingsQuota({
	current,
	walletOpen,
	mobile,
	onOpen,
	fallback,
}: {
	current: boolean;
	walletOpen: boolean;
	mobile: boolean;
	onOpen: MeListProps["onOpen"];
	fallback: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const quota = useQuota().data;
	const catalog = quota?.membership;
	const wallet = catalog?.wallet;
	const checkout = useCheckoutMode(catalog);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	const daily = wallet && walletDaily(wallet);
	const time = wallet && daily && refillTime(wallet, locale, quota?.cycle?.resetsAt);
	const points = wallet && summaryValue(availablePoints(wallet), locale);
	const canPurchase = quota && dailyQuota(quota) && wallet && catalog.plans.length > 0 && checkoutAvailable(checkout);

	return (
		<div className="me-quota">
			{wallet && points && wallet.tier ? (
				<button
					className="me-quota-summary focus-visible:outline-2 hover:bg-[var(--color-bg-hover)]"
					type="button"
					onClick={() => onOpen("quota")}
					aria-current={current ? "page" : undefined}
				>
					<span className="sr-only">{t("me.quota.membership.usageAndCredits")}</span>
					<span className="flex w-full items-center gap-[var(--spacing-2)] text-body font-medium">
						<span className="flex flex-wrap min-w-0 flex-1 items-center gap-x-[var(--spacing-2)] gap-y-[var(--spacing-1)]">
							<span className="flex items-center gap-[var(--spacing-3)]">
								<Gauge
									aria-hidden
									strokeWidth={ICON_STROKE.normal}
									className={cn("shrink-0", mobile ? "size-[var(--icon-md)]" : "size-[var(--icon-sm)]")}
								/>
								<span className="shrink-0">
									{wallet.tier === "free"
										? t("me.quota.membership.free")
										: t("me.quota.membership.planMember", { tier: t(`me.quota.membership.${wallet.tier}`) })}
								</span>
							</span>
							<span className="ms-auto min-w-0 text-end font-semibold [overflow-wrap:anywhere]">
								{t("me.quota.membership.settingsAvailable", { points })}
							</span>
						</span>
						<ChevronRight
							aria-hidden
							strokeWidth={ICON_STROKE.normal}
							className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-tertiary)]"
						/>
					</span>
					{daily && (
						<>
							<span className="flex flex-wrap items-center justify-between gap-x-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
								<span>
									{t("me.quota.membership.settingsDaily", {
										remaining: summaryValue(daily.remaining, locale),
										granted: summaryValue(daily.granted, locale),
									})}
								</span>
								{time && <span>{t("me.quota.membership.settingsRefill", { time })}</span>}
							</span>
							<progress aria-label={t("me.quota.membership.dailyLeft")} value={daily.remaining} max={daily.granted} />
						</>
					)}
				</button>
			) : (
				fallback
			)}
			{canPurchase && !walletOpen ? (
				<div className="grid grid-cols-2 gap-[var(--spacing-2)] px-[var(--spacing-3)] pb-[var(--spacing-3)]">
					<Button pill size="sm" onClick={() => onOpen("quota/plans")}>
						{t("me.quota.membership.center")}
					</Button>
					<Button pill size="sm" onClick={() => onOpen("quota/topup")}>
						{t("me.quota.membership.addPoints")}
					</Button>
				</div>
			) : null}
		</div>
	);
}
