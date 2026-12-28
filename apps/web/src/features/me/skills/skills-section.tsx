import { skillDisplay } from "@yonder/chat-model";
import { Button, Checkbox, EmptyState, ListGroup, SearchInput } from "@yonder/ui-components";
import { useSkillActions, useSkills } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SkillDetailView } from "./skill-detail.tsx";
import { SkillImport } from "./skill-import.tsx";

export function SkillsSection({
	page,
	onOpenPage,
}: {
	page: string | null;
	onOpenPage: (page: string | null) => void;
}) {
	if (page === "import" || page?.startsWith("replace-"))
		return (
			<SkillImport
				key={page}
				{...(page.startsWith("replace-") ? { id: page.slice(8) } : {})}
				onDone={(id) => onOpenPage(`view-${id}`)}
			/>
		);
	if (page?.startsWith("view-")) return <SkillDetailView key={page} id={page.slice(5)} onOpenPage={onOpenPage} />;
	return <SkillsList onOpenPage={onOpenPage} />;
}

function SkillsList({ onOpenPage }: { onOpenPage: (page: string) => void }) {
	const { t, i18n } = useTranslation();
	const skills = useSkills();
	const actions = useSkillActions();
	const side = useOptionalSidePanel();
	const [search, setSearch] = useState("");
	const query = search.trim().toLowerCase();
	const filtered = skills.data?.items
		.map((skill) => ({
			...skill,
			alias: skill.name,
			...skillDisplay(skill, i18n.language),
		}))
		.filter((skill) => `${skill.alias} ${skill.name} ${skill.description}`.toLowerCase().includes(query));
	return (
		<div className="flex flex-col gap-[var(--spacing-4)]">
			<div className="flex justify-end">
				<Button variant="primary" onClick={() => onOpenPage("import")}>
					<span className="inline-flex items-center gap-[var(--spacing-2)]">
						<Plus size={16} aria-hidden />
						{t("skills.import")}
					</span>
				</Button>
			</div>
			<SearchInput
				placeholder={t("skills.search")}
				value={search}
				onChange={(event) => setSearch(event.target.value)}
			/>
			{skills.isLoading ? <p role="status">{t("app.loading")}</p> : null}
			{skills.isError ? (
				<div role="alert">
					<p>{t("skills.loadFailed")}</p>
					<Button variant="link" onClick={() => void skills.refetch()}>
						{t("app.retry")}
					</Button>
				</div>
			) : null}
			{skills.data && !filtered?.length ? (
				<EmptyState variant="inline" title={t(skills.data.items.length ? "skills.noMatches" : "skills.empty")} />
			) : null}
			{(["user", "platform"] as const).map((source) => {
				const group = filtered?.filter((skill) => skill.source === source);
				if (!group?.length) return null;
				return (
					<ListGroup key={source} title={t(`skills.groups.${source}`)}>
						{group.map((skill) => (
							<li
								key={skill.id}
								className="flex items-center gap-[var(--spacing-3)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-3)] last:border-0"
							>
								<button
									type="button"
									onClick={() => {
										if (side) {
											side.open({
												key: `skill:${skill.id}`,
												title: skill.name,
												icon: <Sparkles size={ICON_SIZE.sm} aria-hidden="true" />,
												content: <SkillPane id={skill.id} onOpenPage={onOpenPage} />,
											});
										} else onOpenPage(`view-${skill.id}`);
									}}
									className="flex min-w-0 flex-1 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] text-start"
								>
									<span className="min-w-0 flex-1">
										<span className="block break-words text-body">{skill.name}</span>
										<span className="mt-[var(--spacing-1)] line-clamp-2 wrap-anywhere text-caption text-[var(--color-text-secondary)]">
											{skill.description}
										</span>
									</span>
									<ChevronRight size={16} className="shrink-0 text-[var(--color-text-tertiary)]" aria-hidden />
								</button>
								<Checkbox
									checked={skill.enabled}
									aria-label={t("skills.enable", { name: skill.name })}
									disabled={actions.update.isPending}
									onChange={(event) => actions.update.mutate({ id: skill.id, enabled: event.target.checked })}
								/>
							</li>
						))}
					</ListGroup>
				);
			})}
			{actions.update.isError ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("skills.actionFailed")}
				</p>
			) : null}
		</div>
	);
}

function SkillPane({ id, onOpenPage }: { id: string; onOpenPage: (page: string) => void }) {
	const side = useOptionalSidePanel();
	return (
		<div className="p-[var(--spacing-4)]">
			<SkillDetailView
				id={id}
				onOpenPage={(page) => {
					side?.close();
					if (page) onOpenPage(page);
				}}
			/>
		</div>
	);
}
