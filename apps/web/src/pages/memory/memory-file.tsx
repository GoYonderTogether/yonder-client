import type { MemoryFileContent } from "@yonder/protocol";
import {
	Button,
	ChatGlyph,
	IconButton,
	InlineError,
	Menu,
	type MenuItem,
	RecordingGlyph,
	TaskGlyph,
} from "@yonder/ui-components";
import { ApiError, useEntityProfile, useMemoryFile, useMemoryFileActions } from "@yonder/ui-data";
import { ConfirmDialog, PEOPLE_ENABLED } from "@yonder/ui-shell";
import { ArchiveRestore, Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { UserEditedBadge } from "./memory-edited.tsx";
import { MemoryEditor } from "./memory-editor.tsx";
import { EntityText } from "./memory-entity-link.tsx";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { useMinute } from "./memory-format.ts";
import { entityFileHeader, MemoryMarkdown } from "./memory-markdown.tsx";
import { useSourceNavigation } from "./memory-navigation.ts";
import { MemoryError, MemoryLoading, useErrorText } from "./memory-status.tsx";
import { archivedOriginalPath, isAboutMemoryFile, isArchivedMemoryFile, memoryFileRoute } from "./memory-view.ts";
import { VisibilityControl } from "./memory-visibility.tsx";
import { relativeTime, useAuthorName } from "./memory-who.ts";
import { PersonIdentitySection } from "./person-identity-section.tsx";
import { excerptBody, ShareExcerpt } from "./share-excerpt.tsx";

const SOURCE_ICONS = { meeting: RecordingGlyph, subtask: TaskGlyph, schedule: TaskGlyph } as const;
const SOURCE_LABELS: Record<string, string> = {
	chat: "memory.sourceChat",
	meeting: "memory.sourceMeeting",
	subtask: "memory.sourceTask",
	schedule: "memory.sourceSchedule",
};

/**
 * A file's own page (24 第五节): the title, who changed it and when, its visibility, the Markdown,
 * where it came from, and what the owner can do with it. The owner owns their data, so every live
 * file can be edited and deleted; `/me` files can only be emptied, not deleted (23 第九节).
 *
 * Meta Muse is the reference (2026-11-24): the owner edits the file directly, deletes it, or changes
 * who can see it. Version history and restore are gone from the app.
 *
 * An archived file (under `/archive/`, WAVE2 2026-11-25 §2) reads as it was: read-only, its content
 * and where it came from, because archiving is how content is put away rather than deleted. Its one
 * action is 恢复, which moves it back to the path it was archived from (no confirmation: the move is
 * itself reversible).
 */
export function MemoryFilePage({
	path,
	onDeleted,
	actionHost,
	onDirtyChange,
}: {
	path: string;
	onDeleted: () => void;
	actionHost?: HTMLDivElement | null | undefined;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
	const file = useMemoryFile(path);
	if (file.error)
		return (
			<div className="p-[var(--spacing-4)]">
				<MemoryError error={file.error} retry={() => void file.refetch()} />
			</div>
		);
	if (file.isPending) return <MemoryLoading />;
	return (
		<FileBody
			key={file.data.path}
			file={file.data}
			onDeleted={onDeleted}
			actionHost={actionHost}
			onDirtyChange={onDirtyChange}
		/>
	);
}

function FileBody({
	file,
	onDeleted,
	actionHost,
	onDirtyChange,
}: {
	file: MemoryFileContent;
	onDeleted: () => void;
	actionHost?: HTMLDivElement | null | undefined;
	onDirtyChange: ((dirty: boolean) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const now = useMinute();
	const author = useAuthorName();
	const openFile = useOpenMemoryFile();
	const navigate = useNavigate();
	const actions = useMemoryFileActions();
	const [editing, setEditing] = useState(false);
	const article = useRef<HTMLElement>(null);
	const [excerpt, setExcerpt] = useState("");
	const [deleting, setDeleting] = useState(false);
	const title = file.title || file.path.split("/").at(-1) || file.path;
	const archived = isArchivedMemoryFile(file.path);
	const originalPath = archivedOriginalPath(file.path);
	const deletable = !archived && !file.path.startsWith("/me/");
	const privateProfile = isAboutMemoryFile(file.path);
	const entityPage = entityFileHeader(file.content);
	const error = actions.setVisibility.error;
	const restoreError = actions.move.error;
	const errorText = useErrorText();
	const restoreMessage = (failure: Error) =>
		failure instanceof ApiError && failure.code === "conflict_version"
			? t("memory.restoreConflict")
			: errorText(failure);
	const restore = () => {
		if (!originalPath) return;
		actions.move.mutate(
			{ from: file.path, to: originalPath },
			{
				onSuccess: () => {
					navigate(memoryFileRoute(originalPath), { replace: true });
				},
			},
		);
	};
	const options: MenuItem[] = [];
	const canShare = PEOPLE_ENABLED && !archived && !file.draft && file.visibility !== "secret" && !!file.content.trim();
	if (canShare) options.push({ id: "share", label: t("chat.shareExcerpt") });
	if (!archived && (!file.draft || privateProfile || entityPage))
		options.push({ id: "edit", label: t(entityPage ? "memory.addToProfile" : "memory.edit") });
	if (deletable) options.push({ id: "delete", label: t("memory.deleteFile"), tone: "danger" });
	const menu =
		!editing && options.length ? (
			<Menu
				label={t("app.more")}
				items={options}
				trigger={(props) => (
					<IconButton {...props} aria-label={t("app.more")}>
						<Ellipsis size={20} aria-hidden />
					</IconButton>
				)}
				onSelect={(id) => {
					if (id === "share") setExcerpt(excerptBody(article.current?.querySelector<HTMLElement>(".memory-file-body")));
					if (id === "edit") setEditing(true);
					if (id === "delete") {
						actions.remove.reset();
						setDeleting(true);
					}
				}}
			/>
		) : null;
	return (
		<>
			{actionHost ? (
				createPortal(menu, actionHost)
			) : actionHost === undefined && menu ? (
				<div className="flex justify-end">{menu}</div>
			) : null}
			{excerpt && canShare && <ShareExcerpt text={excerpt} onClose={() => setExcerpt("")} />}
			<article ref={article} className="memory-document flex flex-col gap-[var(--spacing-5)]">
				<h2 className="text-h1 font-semibold [overflow-wrap:anywhere] text-[var(--color-text-primary)]">
					<EntityText text={title} />
				</h2>

				{editing && !archived ? (
					<MemoryEditor file={file} onDone={() => setEditing(false)} onDirtyChange={onDirtyChange} />
				) : file.content.trim() ? (
					<MemoryMarkdown document file={file} onOpen={openFile} />
				) : (
					<p className="text-body text-[var(--color-text-tertiary)]">{t("memory.noContent")}</p>
				)}
			</article>
			{!editing ? (
				<aside className="mt-[var(--spacing-8)] flex flex-col gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)] p-[var(--spacing-4)]">
					<div className="flex flex-wrap items-center gap-x-[var(--spacing-3)] gap-y-[var(--spacing-1)]">
						<p className="text-caption text-[var(--color-text-tertiary)]">
							{t("memory.updatedByline", {
								who: author(file),
								when: relativeTime(file.updatedAt, now, i18n.resolvedLanguage ?? i18n.language, t("memory.justNow")),
							})}
						</p>
						{privateProfile ? (
							<p className="text-caption text-[var(--color-text-tertiary)]">{t("memory.cardPrivate")}</p>
						) : archived ? null : (
							<VisibilityControl
								visibility={file.visibility}
								disabled={false}
								busy={actions.setVisibility.isPending}
								onChange={(visibility) => actions.setVisibility.mutate({ path: file.path, visibility })}
							/>
						)}
						{!archived && file.userEdited ? <UserEditedBadge path={file.path} /> : null}
					</div>
					{entityPage ? <EntityAnswers id={entityPage.id} /> : null}
					{entityPage && file.path.startsWith("/people/") ? <PersonIdentitySection entityId={entityPage.id} /> : null}
					{file.sources.length ? <FileSources file={file} /> : null}
					{archived ? (
						originalPath ? (
							<div className="flex flex-col items-start gap-[var(--spacing-2)]">
								<Button size="sm" loading={actions.move.isPending} onClick={restore}>
									<ArchiveRestore size={16} aria-hidden />
									{t("memory.restore")}
								</Button>
								{restoreError ? <InlineError>{restoreMessage(restoreError)}</InlineError> : null}
							</div>
						) : null
					) : file.draft && !privateProfile ? (
						<div className="flex gap-[var(--spacing-2)]">
							<Button
								variant="primary"
								loading={actions.setVisibility.isPending}
								onClick={() => actions.setVisibility.mutate({ path: file.path, visibility: "public" })}
							>
								{t("memory.makePublic")}
							</Button>
						</div>
					) : null}
					{error ? <MemoryError error={error} /> : null}
				</aside>
			) : null}
			{deleting ? (
				<ConfirmDialog
					open
					title={t("memory.deleteFileQuestion")}
					body={title}
					confirmLabel={t("memory.deleteConfirm")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					busy={actions.remove.isPending}
					error={actions.remove.error ? errorText(actions.remove.error) : null}
					onCancel={() => {
						if (!actions.remove.isPending) setDeleting(false);
					}}
					onConfirm={() => actions.remove.mutate(file.path, { onSuccess: onDeleted })}
				/>
			) : null}
		</>
	);
}

function EntityAnswers({ id }: { id: string }) {
	const { t, i18n } = useTranslation();
	const answers = useEntityProfile(id).data?.answers;
	if (!answers?.length) return null;
	const stamp = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
	return (
		<section className="flex flex-col gap-[var(--spacing-2)]">
			<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">{t("memory.profileAnswers")}</h3>
			{answers.map((item) => (
				<div key={item.entryId}>
					<p className="text-caption text-[var(--color-text-secondary)]">
						<time dateTime={item.answeredAt}>{stamp.format(new Date(item.answeredAt))}</time> · {item.prompt}
					</p>
					<p className="text-body">{item.answer}</p>
				</div>
			))}
		</section>
	);
}

/** Where the file came from: a conversation, a meeting or an item, each opening what it names. */
function FileSources({ file }: { file: MemoryFileContent }) {
	const { t } = useTranslation();
	const navigate = useSourceNavigation();
	return (
		<section className="flex flex-col gap-[var(--spacing-2)]">
			<h3 className="text-caption font-medium text-[var(--color-text-tertiary)]">{t("memory.sources")}</h3>
			<ul className="flex flex-col gap-[var(--spacing-1)]">
				{file.sources.map((source) => {
					const Icon = SOURCE_ICONS[source.connector as keyof typeof SOURCE_ICONS] ?? ChatGlyph;
					const label = source.title || t(SOURCE_LABELS[source.connector] ?? "memory.sourceChat");
					const open = navigate.file(source);
					const content = (
						<>
							<Icon size={16} aria-hidden className="shrink-0 text-[var(--color-text-tertiary)]" />
							<span className="min-w-0 truncate">{label}</span>
						</>
					);
					return (
						<li key={source.eventId}>
							{open ? (
								<button
									type="button"
									onClick={open}
									className="flex w-full items-center gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] py-[var(--spacing-2)] text-start text-body text-[var(--color-accent-text)] hover:bg-[var(--color-bg-hover)]"
								>
									{content}
								</button>
							) : (
								<div className="flex items-center gap-[var(--spacing-2)] px-[var(--spacing-2)] py-[var(--spacing-1)] text-body text-[var(--color-text-secondary)]">
									{content}
								</div>
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}
