import { skillDisplay } from "@yonder/chat-model";
import { Button, Checkbox, SelectField } from "@yonder/ui-components";
import { useSkill, useSkillActions, useSkillFile } from "@yonder/ui-data";
import { ConfirmDialog, PEOPLE_ENABLED } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TextCopyDialog } from "../../../pages/forward-message-dialog.tsx";

export function SkillDetailView({ id, onOpenPage }: { id: string; onOpenPage: (page: string | null) => void }) {
	const { t, i18n } = useTranslation();
	const skill = useSkill(id);
	const actions = useSkillActions();
	const [expanded, setExpanded] = useState(false);
	const [file, setFile] = useState("SKILL.md");
	const [recommend, setRecommend] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const path = skill.data?.files.includes(file) ? file : "SKILL.md";
	const content = useSkillFile(id, expanded && skill.data?.canEdit ? skill.data.revision : "", path);
	if (skill.isLoading) return <p role="status">{t("app.loading")}</p>;
	if (skill.isError || !skill.data)
		return (
			<div role="alert">
				<p>{t("skills.loadFailed")}</p>
				<Button onClick={() => void skill.refetch()}>{t("app.retry")}</Button>
			</div>
		);
	const entry = { ...skill.data, ...skillDisplay(skill.data, i18n.language) };
	return (
		<div className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
			<div>
				<h2 className="break-words text-h3 font-semibold">{entry.name}</h2>
				<p className="mt-[var(--spacing-2)] whitespace-pre-wrap wrap-anywhere text-body text-[var(--color-text-secondary)]">
					{entry.description}
				</p>
				<p className="mt-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]">
					{t(`skills.source.${entry.source}`)}
				</p>
			</div>
			<Checkbox
				checked={entry.enabled}
				aria-label={t("skills.enable", { name: entry.name })}
				disabled={actions.update.isPending}
				onChange={(event) => actions.update.mutate({ id, enabled: event.target.checked })}
			>
				{t(entry.enabled ? "skills.enabled" : "skills.disabled")}
			</Checkbox>
			{PEOPLE_ENABLED && entry.source === "platform" && !entry.canEdit && (
				<>
					<Button className="self-start" onClick={() => setRecommend(true)}>
						{t("chat.recommendSkill")}
					</Button>
					{recommend && (
						<TextCopyDialog
							body={[
								t("chat.skillName", { name: [entry.displayNameZh, entry.name].filter(Boolean).join(" · ") }),
								entry.description,
								t("chat.skillInstructions", { name: entry.name }),
							].join("\n\n")}
							title={t("chat.recommendSkill")}
							onClose={() => setRecommend(false)}
						/>
					)}
				</>
			)}
			{entry.canEdit ? (
				<details onToggle={(event) => setExpanded(event.currentTarget.open)}>
					<summary className="cursor-pointer text-body">{t("skills.files")}</summary>
					<SelectField
						label={t("skills.file")}
						value={path}
						options={entry.files.map((name) => ({ value: name, label: name }))}
						onChange={setFile}
					/>
					{content.isLoading ? <p role="status">{t("app.loading")}</p> : null}
					{content.isError ? <Button onClick={() => void content.refetch()}>{t("app.retry")}</Button> : null}
					{content.data ? (
						<pre className="max-h-[calc(var(--control-md)*10)] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] p-[var(--spacing-4)] text-caption text-[var(--color-text-primary)]">
							{content.data.content}
						</pre>
					) : null}
				</details>
			) : null}
			{entry.canEdit ? (
				<div className="flex flex-wrap gap-[var(--spacing-2)]">
					<Button onClick={() => onOpenPage(`replace-${id}`)}>{t("skills.replace")}</Button>
					<Button variant="danger" loading={actions.remove.isPending} onClick={() => setConfirmDelete(true)}>
						{t("skills.delete")}
					</Button>
					<ConfirmDialog
						open={confirmDelete}
						title={t("skills.deleteConfirm", { name: entry.name })}
						confirmLabel={t("skills.delete")}
						cancelLabel={t("app.cancel")}
						closeLabel={t("app.close")}
						backLabel={t("app.back")}
						busy={actions.remove.isPending}
						error={actions.remove.isError ? t("chatActions.failed") : null}
						onCancel={() => {
							if (!actions.remove.isPending) {
								actions.remove.reset();
								setConfirmDelete(false);
							}
						}}
						onConfirm={() => {
							actions.remove.mutate(id, {
								onSuccess: () => {
									setConfirmDelete(false);
									onOpenPage(null);
								},
							});
						}}
					/>
				</div>
			) : null}
			{actions.update.isError ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("skills.actionFailed")}
				</p>
			) : null}
		</div>
	);
}
