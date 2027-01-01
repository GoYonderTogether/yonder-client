import type { MemoryFileSummary } from "@yonder/protocol";
import { EmptyState, ListGroup, ListRow, SearchInput } from "@yonder/ui-components";
import { useMemoryFile, useMemoryFiles, useMemoryFolders } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { CalendarRange, FolderOpen, Globe, History, LockKeyhole, NotebookPen } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { documentPreview } from "../message-preview.ts";
import { ArchivedGroup } from "./memory-archive.tsx";
import { MemoryFileRow } from "./memory-file-list.tsx";
import { MemoryFileTree } from "./memory-file-tree.tsx";
import { MemoryError } from "./memory-status.tsx";
import {
	ABOUT_PATHS,
	fileGroup,
	groupFolderPath,
	groupPrefix,
	isInlineMemoryGroup,
	MEMORY_ABOUT_PATH,
	type MemoryView,
	memoryFileRoute,
	memoryFolderNames,
	memoryGroupRoute,
	NOTE_GROUPS,
	pathLastSegment,
	searchMemoryFiles,
} from "./memory-view.ts";
import { useMemoryNavigation } from "./use-memory-navigation.ts";

const ORDER = [...NOTE_GROUPS, "sources", "digests", "public"];

export interface MemoryGroupSummary {
	group: string;
	files: number;
	drafts: number;
}

/** Groups in the order of 24 第五节, connectors by name; the private profile's two `/me` files are in no group. */
export function summarizeGroups(files: readonly MemoryFileSummary[]): MemoryGroupSummary[] {
	const groups = new Map<string, MemoryGroupSummary>();
	for (const file of files) {
		const group = fileGroup(file.path);
		if (!group) continue;
		// Archived files have their own folded group under the list rather than a tile among the live ones.
		if (group === "archived") continue;
		const current = groups.get(group) ?? { group, files: 0, drafts: 0 };
		current.files += 1;
		if (file.draft) current.drafts += 1;
		groups.set(group, current);
	}
	const rank = (group: string) => ORDER.indexOf(group.split(":")[0] ?? group);
	return [...groups.values()].sort((a, b) => rank(a.group) - rank(b.group) || a.group.localeCompare(b.group));
}

/**
 * A group's name, as the server names its folder (D1, README 2026-11-25 第 6.2 节): `notes` is the
 * name of `/notes`, `sources:会议` the name of that connector's folder, and so on. Nothing here writes
 * a folder's name down, so a system folder reads in the owner's language and a renamed one keeps the
 * owner's word. Before the folders load, or for a folder the server has not named, the path's last
 * segment stands in.
 */
export function useGroupName() {
	const folders = useMemoryFolders();
	const name = memoryFolderNames(folders.data?.items ?? []);
	return (group: string) => {
		const path = groupFolderPath(group);
		return path ? name(path) : pathLastSegment(group);
	};
}

function GroupIcon({ group }: { group: string }) {
	const Icon =
		group === "notes" ? NotebookPen : group === "digests" ? CalendarRange : group === "public" ? Globe : FolderOpen;
	return <Icon size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />;
}

function useGroups() {
	const query = useMemoryFiles();
	return { query, groups: query.data ? summarizeGroups(query.data.items) : [] };
}

function GroupMeta({ summary }: { summary: MemoryGroupSummary }) {
	const { t } = useTranslation();
	return (
		<>
			{t("memory.fileCount", { count: summary.files })}
			{summary.drafts ? (
				<span className="text-[var(--color-warning)]">
					{" · "}
					{t("memory.pendingCount", { count: summary.drafts })}
				</span>
			) : null}
		</>
	);
}

export function AboutEntry({ selected = false, botName }: { selected?: boolean; botName?: string }) {
	const { t, i18n } = useTranslation();
	const navigate = useMemoryNavigation();
	const descriptionId = useId();
	const title = botName
		? t("records.about", {
				name: i18n.language.startsWith("zh") && /[a-z0-9]$/i.test(botName) ? `${botName} ` : botName,
			})
		: t("memory.aboutAiTitle");
	const impression = useMemoryFile(ABOUT_PATHS[0]);
	const content = impression.isSuccess ? impression.data.content : undefined;
	const preview = typeof content === "string" ? documentPreview(content) : "";
	return (
		<ListGroup>
			<ListRow
				leading={<LockKeyhole size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />}
				title={title}
				aria-label={title}
				aria-describedby={preview ? descriptionId : undefined}
				subtitle={
					preview ? (
						<span
							id={descriptionId}
							className={botName ? "block truncate" : "line-clamp-3 whitespace-normal wrap-anywhere"}
						>
							{preview}
						</span>
					) : undefined
				}
				selected={selected}
				chevron
				onClick={() => navigate(MEMORY_ABOUT_PATH)}
			/>
		</ListGroup>
	);
}

export function MemoryColumn({ view, compact = false }: { view: MemoryView; compact?: boolean }) {
	const { t } = useTranslation();
	const navigate = useMemoryNavigation();
	const name = useGroupName();
	const { query, groups } = useGroups();
	const groupView = view.kind === "group" ? view : null;
	const inlineView = groupView && isInlineMemoryGroup(groupView.group) ? groupView : null;
	const selected = inlineView || view.kind === "home" ? "timeline" : (groupView?.group ?? view.kind);
	const activePath =
		view.kind === "file"
			? view.path
			: inlineView
				? `${groupPrefix(inlineView.group)}${inlineView.directory ? `${inlineView.directory}/` : ""}`
				: null;
	return (
		<FileSearch files={query.data?.items ?? []} activePath={activePath}>
			<AboutEntry selected={selected === "about"} />
			<ListGroup title={t("memory.allTitle")}>
				{compact ? null : (
					<ListRow
						leading={<History size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />}
						title={t("memory.timeline")}
						selected={selected === "timeline"}
						onClick={() => navigate("/memory/timeline")}
					/>
				)}
				{query.isSuccess && !groups.length ? <EmptyState variant="inline" as="li" title={t("memory.noFiles")} /> : null}
				{groups.map((summary) =>
					!compact && isInlineMemoryGroup(summary.group) ? (
						<MemoryFileTree
							key={summary.group}
							prefix={groupPrefix(summary.group) ?? ""}
							title={name(summary.group)}
							icon={<GroupIcon group={summary.group} />}
							meta={<GroupMeta summary={summary} />}
							files={query.data?.items ?? []}
							activePath={activePath}
						/>
					) : (
						<ListRow
							key={summary.group}
							leading={<GroupIcon group={summary.group} />}
							title={name(summary.group)}
							trailing={<GroupMeta summary={summary} />}
							selected={selected === summary.group}
							onClick={() => navigate(memoryGroupRoute(summary.group))}
						/>
					),
				)}
			</ListGroup>
			<ArchivedGroup />
			{query.error ? <MemoryError error={query.error} retry={() => void query.refetch()} /> : null}
		</FileSearch>
	);
}

function FileSearch({
	files,
	activePath,
	children,
}: {
	files: readonly MemoryFileSummary[];
	activePath: string | null;
	children: ReactNode;
}) {
	const { t } = useTranslation();
	const navigate = useMemoryNavigation();
	const folders = useMemoryFolders();
	const [query, setQuery] = useState("");
	const searching = Boolean(query.trim());
	const results = searching ? searchMemoryFiles(files, query, memoryFolderNames(folders.data?.items ?? [])) : [];
	return (
		<div className="flex min-w-0 flex-col gap-[var(--spacing-3)] p-[var(--spacing-2)]">
			<SearchInput
				fieldSize="sm"
				placeholder={t("memory.searchFiles")}
				value={query}
				onChange={(event) => setQuery(event.target.value)}
			/>
			{searching ? (
				<ListGroup>
					{results.length ? (
						results.map(({ file, folder }) => (
							<MemoryFileRow
								key={file.path}
								file={file}
								selected={file.path === activePath}
								subtitle={folder}
								onClick={() => navigate(memoryFileRoute(file.path))}
							/>
						))
					) : (
						<EmptyState variant="inline" as="li" title={t("memory.noFileMatches")} />
					)}
				</ListGroup>
			) : null}
			<div hidden={searching}>
				<div className="flex flex-col gap-[var(--spacing-6)]">{children}</div>
			</div>
		</div>
	);
}
