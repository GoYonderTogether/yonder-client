import type { EntityContactKind, PersonIdentitySource } from "@yonder/protocol";
import { Button, InlineError } from "@yonder/ui-components";
import { useEntityIdentity, useUpdateEntityLink } from "@yonder/ui-data";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RecordButton } from "./record-source.tsx";

const ROLE_LABELS = new Set(["speaker", "mention", "sender", "author", "participant", "about", "depicted", "person"]);

function SourceRow({
	entityId,
	source,
	busy,
	onDecide,
}: {
	entityId: string;
	source: PersonIdentitySource;
	busy: boolean;
	onDecide: (state: "confirmed" | "rejected" | "removed") => void;
}) {
	const { t, i18n } = useTranslation();
	const roleKey = ROLE_LABELS.has(source.role) ? `memory.personRole_${source.role}` : null;
	const when = source.occurredAt
		? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(source.occurredAt))
		: null;
	const meta = [source.sourceLabel ?? source.namespace, roleKey ? t(roleKey) : source.role, when]
		.filter(Boolean)
		.join(" · ");
	const label = source.name || source.sourceLabel || source.subjectId;
	const canOpenEvent = source.originKind === "event" && source.originId?.startsWith("mev_");
	return (
		<li
			className="flex flex-wrap items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-card)] px-[var(--spacing-3)] py-[var(--spacing-2)]"
			data-person-source-state={source.state}
		>
			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
					{canOpenEvent && source.originId ? (
						<RecordButton
							eventId={source.originId}
							className="truncate text-body font-medium text-[var(--color-accent-text)]"
						>
							{label}
						</RecordButton>
					) : (
						<span className="truncate text-body font-medium text-[var(--color-text-primary)]">{label}</span>
					)}
				</div>
				{meta ? <p className="text-caption text-[var(--color-text-tertiary)]">{meta}</p> : null}
			</div>
			<div className="flex shrink-0 items-center gap-[var(--spacing-1)]" data-entity-id={entityId}>
				{source.state === "suggested" ? (
					<>
						<Button size="sm" variant="primary" disabled={busy} onClick={() => onDecide("confirmed")}>
							{t("memory.personConfirmLink")}
						</Button>
						<Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide("rejected")}>
							{t("memory.personRejectLink")}
						</Button>
					</>
				) : source.state === "confirmed" ? (
					<Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide("removed")}>
						{t("memory.personRemoveLink")}
					</Button>
				) : (
					<Button size="sm" variant="ghost" disabled={busy} onClick={() => onDecide("confirmed")}>
						{t("memory.personConfirmLink")}
					</Button>
				)}
			</div>
		</li>
	);
}

/**
 * Owner-private identity review panel: aliases, masked contacts (explicit per-kind reveal),
 * and confirm/reject/unlink actions across all linked sources.
 */
export function PersonIdentitySection({ entityId }: { entityId: string }) {
	const { t } = useTranslation();
	const [revealed, setRevealed] = useState<EntityContactKind | undefined>(undefined);
	const identity = useEntityIdentity(entityId, revealed);
	const updateLink = useUpdateEntityLink(entityId);
	const data = identity.data;
	if (!data) return null;

	const groups = [
		{
			key: "confirmed",
			title: t("memory.personSourcesConfirmed"),
			items: data.sources.filter((s) => s.state === "confirmed"),
		},
		{
			key: "suggested",
			title: t("memory.personSourcesSuggested"),
			items: data.sources.filter((s) => s.state === "suggested"),
		},
		{
			key: "rejected",
			title: t("memory.personSourcesRejected"),
			items: data.sources.filter((s) => s.state === "rejected" || s.state === "removed"),
		},
	].filter((g) => g.items.length > 0);

	return (
		<section className="flex flex-col gap-[var(--spacing-4)]" data-person-identity-section={entityId}>
			{data.aliases.length > 0 ? (
				<div className="flex flex-col gap-[var(--spacing-1)]">
					<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">{t("memory.personAliases")}</h3>
					<div className="flex flex-wrap gap-[var(--spacing-1)]">
						{data.aliases.map((alias) => (
							<span
								key={alias}
								className="rounded-[var(--radius-full)] bg-[var(--color-bg-card)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
							>
								{alias}
							</span>
						))}
					</div>
				</div>
			) : null}

			{data.contacts.length > 0 ? (
				<div className="flex flex-col gap-[var(--spacing-2)]">
					<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">{t("memory.personContacts")}</h3>
					<ul className="flex flex-col gap-[var(--spacing-1)]">
						{data.contacts.map((contact) => {
							const isRevealed = !contact.masked;
							const kindLabel = t(`memory.personContactKind_${contact.kind}`);
							return (
								<li
									key={`${contact.kind}:${contact.label ?? ""}:${contact.value}`}
									className="flex items-center justify-between gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-card)] px-[var(--spacing-3)] py-[var(--spacing-2)]"
								>
									<div className="min-w-0">
										<span className="text-caption text-[var(--color-text-tertiary)]">
											{contact.label ? `${kindLabel} · ${contact.label}` : kindLabel}
										</span>
										<p className="truncate text-body text-[var(--color-text-primary)]">{contact.value}</p>
									</div>
									<Button size="sm" variant="ghost" onClick={() => setRevealed(isRevealed ? undefined : contact.kind)}>
										{t(isRevealed ? "memory.personHideContact" : "memory.personRevealContact")}
									</Button>
								</li>
							);
						})}
					</ul>
				</div>
			) : null}

			<div className="flex flex-col gap-[var(--spacing-2)]">
				<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">{t("memory.personSources")}</h3>
				{updateLink.error ? <InlineError>{t("memory.personLinkUpdateFailed")}</InlineError> : null}
				{groups.length === 0 ? (
					<p className="text-caption text-[var(--color-text-tertiary)]">{t("memory.personSourcesEmpty")}</p>
				) : (
					groups.map((group) => (
						<div key={group.key} className="flex flex-col gap-[var(--spacing-1)]">
							<h4 className="text-caption text-[var(--color-text-tertiary)]">{group.title}</h4>
							<ul className="flex flex-col gap-[var(--spacing-1)]">
								{group.items.map((source) => (
									<SourceRow
										key={`${source.subjectKind}:${source.subjectId}`}
										entityId={entityId}
										source={source}
										busy={updateLink.isPending}
										onDecide={(state) =>
											updateLink.mutate({
												subjectKind: source.subjectKind,
												subjectId: source.subjectId,
												state,
												expectedVersion: source.version,
											})
										}
									/>
								))}
							</ul>
						</div>
					))
				)}
			</div>
		</section>
	);
}
