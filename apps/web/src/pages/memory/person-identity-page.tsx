import { Button } from "@yonder/ui-components";
import { useEntityIdentity, useEntityProfile } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { MemoryError, MemoryLoading } from "./memory-status.tsx";
import { PersonIdentitySection } from "./person-identity-section.tsx";

/** Standalone detail view for a person entity that does not yet have a `/people/*.md` page. */
export function PersonIdentityPage({ entityId }: { entityId: string }) {
	const { t } = useTranslation();
	const openFile = useOpenMemoryFile();
	const profile = useEntityProfile(entityId);
	const identity = useEntityIdentity(entityId);
	if (identity.isError)
		return (
			<div className="p-[var(--spacing-4)]">
				<MemoryError error={identity.error} retry={() => void identity.refetch()} />
			</div>
		);
	if (identity.isPending) return <MemoryLoading />;
	const data = identity.data;
	const pagePath = profile.data?.path;
	return (
		<div className="memory-document flex flex-col gap-[var(--spacing-5)]">
			<header className="flex flex-wrap items-center justify-between gap-[var(--spacing-3)]">
				<div className="min-w-0">
					<h2 className="text-h1 font-semibold [overflow-wrap:anywhere] text-[var(--color-text-primary)]">
						{data.name}
					</h2>
					<p className="text-caption text-[var(--color-text-tertiary)]">{data.relation}</p>
				</div>
				{pagePath ? (
					<Button size="sm" variant="secondary" onClick={() => openFile(pagePath, data.name)}>
						{t("memory.personOpenPage")}
					</Button>
				) : null}
			</header>
			{!pagePath ? (
				<p className="text-body text-[var(--color-text-secondary)]">{t("memory.personNoPageHint")}</p>
			) : null}
			<aside className="flex flex-col gap-[var(--spacing-4)] rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)] p-[var(--spacing-4)]">
				<PersonIdentitySection entityId={entityId} />
			</aside>
		</div>
	);
}
