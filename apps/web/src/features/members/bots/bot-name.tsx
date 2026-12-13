import type { ConversationMember, Member } from "@yonder/protocol";
import { cn } from "@yonder/ui-components";
import { Star } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

function MainBotStar() {
	const { t } = useTranslation();
	return (
		<span
			data-bot-label
			title={t("bots.mainLabel")}
			className="inline-flex h-[var(--spacing-5)] shrink-0 items-center justify-center text-[var(--color-bot-star)]"
		>
			<Star aria-hidden className="size-[var(--icon-sm)]" fill="currentColor" />
			<span className="sr-only">{t("bots.mainLabel")}</span>
		</span>
	);
}

export function BotSwitchLabel({
	name,
	primary,
	remark,
}: {
	name: string;
	primary: boolean | undefined;
	remark?: string | undefined;
}) {
	return (
		<span className="flex min-w-0 items-center gap-[var(--spacing-1)]">
			<span className={remark ? "min-w-0 max-w-1/2 shrink-0 truncate" : "min-w-0 truncate"} title={name}>
				{name}
			</span>{" "}
			{primary && <MainBotStar />}
			{remark && (
				<span
					data-bot-switcher-remark
					title={remark}
					className="min-w-0 truncate border-s border-[var(--color-border-default)] ps-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
				>
					{remark}
				</span>
			)}
		</span>
	);
}

export function BotName({
	name,
	ownedBot,
	owner,
	compact,
}: {
	name: ReactNode;
	ownedBot?: Member | undefined;
	owner?: ConversationMember["botOwner"];
	compact?: "list" | "header";
}) {
	const { t } = useTranslation();
	const showOwner = owner !== undefined;
	const role = showOwner ? undefined : ownedBot?.botRoleLabel;
	const primary = !showOwner && ownedBot?.isDefault;

	const ownerText = owner?.displayName.trim() || t("bots.externalOwner");
	return (
		<span
			data-bot-name
			className={cn(
				"min-w-0 max-w-full items-center gap-[var(--spacing-1)]",
				compact ? "flex" : "inline-flex flex-wrap align-top",
				// The header chip is as wide as its content and only truncates once it reaches the content width.
				compact === "header" && "w-max justify-center",
			)}
		>
			<span
				data-bot-display-name
				className={
					compact === "header"
						? "min-w-[2em] truncate"
						: compact
							? cn("truncate", role ? "min-w-[min(2em,100%)] max-w-max flex-[1_1_0]" : "min-w-[min(3em,100%)]")
							: "min-w-0 max-w-full wrap-anywhere"
				}
				title={typeof name === "string" ? name : undefined}
			>
				{name}
			</span>{" "}
			{showOwner ? (
				<>
					<span
						data-bot-owner
						title={ownerText}
						className={cn(
							"text-caption font-normal text-[var(--color-avatar-4-fg)]",
							compact === "header"
								? "min-w-[2em] truncate"
								: compact
									? "min-w-[min(3.2em,100%)] truncate"
									: "min-w-0 max-w-full wrap-anywhere",
						)}
					>
						{ownerText}
					</span>{" "}
				</>
			) : null}
			{primary ? (
				<MainBotStar />
			) : (
				<span
					data-bot-label
					className="inline-flex h-[var(--spacing-5)] shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] px-[var(--spacing-2)] text-caption font-medium text-[var(--color-text-secondary)]"
				>
					{t("bots.aiLabel")}
				</span>
			)}
			{role ? (
				<>
					{" "}
					<span
						data-bot-duty
						title={role}
						className={cn(
							"border-s border-[var(--color-border-default)] ps-[var(--spacing-1)] text-caption font-normal text-[var(--color-text-secondary)]",
							compact ? "min-w-0 truncate" : "min-w-0 max-w-full wrap-anywhere",
						)}
					>
						{role}
					</span>
				</>
			) : null}
		</span>
	);
}
