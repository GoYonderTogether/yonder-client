import { Avatar, cn } from "@yonder/ui-components";
import { useMe, useQuota } from "@yonder/ui-data";
import { ListFrame, useShellChrome } from "@yonder/ui-shell";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { ChevronRight, Gauge, Info, type LucideIcon } from "lucide-react";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { InviteEntry } from "../components/invite-section.tsx";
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

export function MeList({ current, onOpen }: MeListProps) {
	const { t } = useTranslation();
	const person = useMe().data?.member;
	const { mode } = useShellChrome();
	const mobile = mode === "mobile";
	const tier = useQuota().data?.membership?.wallet?.tier;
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
						{id === "quota" && tier && (
							<span className="text-caption text-[var(--color-text-secondary)]">
								{tier === "free"
									? t("me.quota.membership.free")
									: t("me.quota.membership.planMember", { tier: t(`me.quota.membership.${tier}`) })}
							</span>
						)}
					</>
				)}
				{(mobile || id === "quota") && (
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
								<div className="me-quota">{row("quota", t("me.quota.membership.usageAndCredits"), Gauge)}</div>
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
