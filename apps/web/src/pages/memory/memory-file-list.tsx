import type { MemoryFileSummary } from "@yonder/protocol";
import { EmptyState, FolderGlyph, ListGroup, ListRow } from "@yonder/ui-components";
import { useMemoryFiles, useMemoryFolders, usePeopleDirectory } from "@yonder/ui-data";
import { UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useMinute } from "./memory-format.ts";
import { MemoryError, MemoryLoading } from "./memory-status.tsx";
import {
	archivedFolderName,
	groupPrefix,
	isArchivedMemoryFile,
	memoryFolderNames,
	memoryPersonRoute,
	NOTE_GROUPS,
} from "./memory-view.ts";
import { VisibilityMark } from "./memory-visibility.tsx";
import { relativeTime } from "./memory-who.ts";

const DIGEST_GROUPS: Record<string, string> = {
	day: "memory.digestDay",
	week: "memory.digestWeek",
	month: "memory.digestMonth",
};

interface Group {
	key: string;
	/** The top group's name, shown once above its first list. */
	heading: string;
	/** A sub-group's name: a connector's folder or a summary period. */
	title?: string;
	files: MemoryFileSummary[];
}

export function groupFiles(
	files: readonly MemoryFileSummary[],
	t: (key: string) => string,
	folderName: (path: string) => string = (path) => path.slice(path.lastIndexOf("/") + 1) || path,
): Group[] {
	const newest = (items: MemoryFileSummary[]) => items.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	const live = files.filter((file) => !isArchivedMemoryFile(file.path));
	const under = (prefix: string) => live.filter((file) => file.path.startsWith(prefix));
	const split = (prefix: string) => {
		const groups = new Map<string, MemoryFileSummary[]>();
		for (const file of under(prefix)) {
			const name = file.path.slice(prefix.length).split("/")[0] ?? "";
			groups.set(name, [...(groups.get(name) ?? []), file]);
		}
		return groups;
	};
	const result: Group[] = [];
	for (const key of NOTE_GROUPS) {
		const items = under(`/${key}/`);
		if (items.length) result.push({ key, heading: folderName(`/${key}`), files: newest(items) });
	}
	for (const [name, items] of split("/sources/"))
		result.push({
			key: `sources:${name}`,
			heading: folderName("/sources"),
			title: folderName(`/sources/${name}`),
			files: newest(items),
		});
	const digests = split("/digests/");
	for (const period of Object.keys(DIGEST_GROUPS)) {
		const items = digests.get(period);
		if (items?.length)
			result.push({
				key: `digests:${period}`,
				heading: folderName("/digests"),
				title: folderName(`/digests/${period}`),
				files: newest(items),
			});
	}
	const published = under("/public/");
	if (published.length) result.push({ key: "public", heading: folderName("/public"), files: newest(published) });
	const archived = files.filter((file) => isArchivedMemoryFile(file.path));
	if (archived.length) result.push({ key: "archived", heading: t("memory.archivedFolder"), files: newest(archived) });
	return result;
}

/** One group's files (a connector, notes, summaries, public); summaries keep their period sub-lists. */
export function MemoryFileList({
	group,
	directory,
	current,
	onOpen,
	onFolder,
}: {
	group: string;
	directory?: string | undefined;
	current: string | null;
	onOpen: (path: string, title?: string) => void;
	onFolder: (path: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const now = useMinute();
	const navigate = useNavigate();
	const query = useMemoryFiles();
	const folders = useMemoryFolders();
	const isPeopleRoot = group === "people" && !directory;
	const peopleDirectory = usePeopleDirectory("", isPeopleRoot);
	const folderName = memoryFolderNames(folders.data?.items ?? []);
	const locale = i18n.resolvedLanguage ?? i18n.language;
	if (query.error) return <MemoryError error={query.error} retry={() => void query.refetch()} />;
	if (query.isPending) return <MemoryLoading />;
	const prefix = groupPrefix(group);
	const directoryPrefix = prefix && `${prefix}${directory ? `${directory}/` : ""}`;
	const matches = directoryPrefix ? query.data.items.filter((file) => file.path.startsWith(directoryPrefix)) : [];
	// Archived files are the group itself rather than a sub-group of anything; every other group is
	// split by what its files are.
	const groups: Group[] = directoryPrefix
		? group === "archived"
			? [{ key: "archived", heading: t("memory.archivedFolder"), files: matches }]
			: groupFiles(matches, t)
		: [];
	const fileTitles = new Set(matches.map((f) => f.title.trim()));
	const unpagedPeople = isPeopleRoot
		? (peopleDirectory.data?.people ?? []).filter((p) => !fileTitles.has(p.name.trim()))
		: [];
	if ((!directoryPrefix || !groups.length || (group === "archived" && !matches.length)) && !unpagedPeople.length)
		return <EmptyState icon={<FolderGlyph size={24} />} title={t("memory.noFiles")} />;
	return (
		<div className="flex flex-col gap-[var(--spacing-5)] py-[var(--spacing-2)]">
			{groups.map((sub) => {
				const first = (file: MemoryFileSummary) =>
					directoryPrefix ? file.path.slice(directoryPrefix.length).split("/") : [file.path];
				const folders =
					group === "digests"
						? []
						: [
								...new Set(
									sub.files.flatMap((file) => {
										const [name, next] = first(file);
										return name && next ? [name] : [];
									}),
								),
							].toSorted((a, b) => a.localeCompare(b, locale));
				const files = group === "digests" ? sub.files : sub.files.filter((file) => first(file).length === 1);
				return (
					<ListGroup key={sub.key} title={sub.key.startsWith("digests:") ? sub.title : undefined}>
						{folders.map((folder) => (
							<ListRow
								key={`folder:${folder}`}
								title={
									group === "archived" && !directory
										? archivedFolderName(folder, folderName)
										: group === "archived"
											? archivedFolderName(folder, folderName)
											: folderName(`${prefix}${directory ? `${directory}/` : ""}${folder}`) || folder
								}
								leading={<FolderGlyph size={20} aria-hidden />}
								chevron
								onClick={() => onFolder(directory ? `${directory}/${folder}` : folder)}
							/>
						))}
						{files.map((file) => (
							<MemoryFileRow
								key={file.path}
								file={file}
								subtitle={relativeTime(file.updatedAt, now, locale, t("memory.justNow"))}
								selected={file.path === current}
								onClick={() => onOpen(file.path, file.title)}
							/>
						))}
					</ListGroup>
				);
			})}
			{unpagedPeople.length > 0 ? (
				<ListGroup title={t("memory.personOtherPeople")}>
					{unpagedPeople.map((person) => (
						<ListRow
							key={person.id}
							title={person.name}
							subtitle={person.relation}
							leading={<UserRound size={20} aria-hidden />}
							chevron
							onClick={() => navigate(memoryPersonRoute(person.id), { state: { fromFileLink: true } })}
						/>
					))}
				</ListGroup>
			) : null}
		</div>
	);
}

export function MemoryFileRow({
	file,
	subtitle,
	selected,
	onClick,
	className,
}: {
	file: MemoryFileSummary;
	subtitle: string;
	selected: boolean;
	onClick: () => void;
	className?: string;
}) {
	const { t } = useTranslation();
	return (
		<ListRow
			title={file.title || file.path.split("/").at(-1)}
			subtitle={subtitle}
			trailing={
				<span className="flex items-center gap-[var(--spacing-2)]">
					{file.draft ? <span className="text-[var(--color-warning)]">{t("memory.pending")}</span> : null}
					<VisibilityMark visibility={file.visibility} />
				</span>
			}
			selected={selected}
			onClick={onClick}
			className={className}
		/>
	);
}
