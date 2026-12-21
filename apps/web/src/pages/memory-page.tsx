import { EmptyState, IconButton } from "@yonder/ui-components";
import { useMemoryFolders, usePerson } from "@yonder/ui-data";
import { ListFrame, locate, PageFrame, PageLayers, ShellProvider, useShellChrome } from "@yonder/ui-shell";
import { FileText, FolderOpen, History } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { FileQuoteHost } from "../app/reading-source.tsx";
import { MemoirTimeline } from "./memory/memoir/memoir-timeline.tsx";
import { MemoryAbout } from "./memory/memory-about.tsx";
import { MemoryFilePage } from "./memory/memory-file.tsx";
import { MemoryFileList } from "./memory/memory-file-list.tsx";
import { MemoryColumn, useGroupName } from "./memory/memory-home.tsx";
import {
	archivedFolderName,
	groupPrefix,
	isInlineMemoryGroup,
	type MemoryView,
	memoryDetailParent,
	memoryFileParent,
	memoryFileRoute,
	memoryFolderNames,
	memoryFolderRoute,
	readMemoryView,
} from "./memory/memory-view.ts";
import "./memory/memory.css";
import "./memory/memory-entry.css";
import "./memory/memory-drawer.css";
import "./memory/memory-overlay.css";

/** A group page's title: a folder's own name, or the group's name when it is the group's root. */
function groupTitle(
	group: string,
	directory: string | undefined,
	groupName: (group: string) => string,
	folderName: (path: string) => string,
) {
	if (!directory) return groupName(group);
	// Each level's name comes from the server, so a system folder reads in the owner's language and a
	// renamed one keeps their word; the archived group is named by the folder it came from.
	const prefix = groupPrefix(group) ?? "";
	const names = directory.split("/").map((_, index, parts) => {
		const path = `${prefix}${parts.slice(0, index + 1).join("/")}`;
		return group === "archived" ? archivedFolderName(parts[index] ?? "", folderName) : folderName(path);
	});
	return names.at(-1) ?? "";
}

export function MemoryList({ view }: { view: MemoryView }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const person = usePerson();
	const { state } = useLocation();
	const entryId = typeof state?.memoryEntry === "string" ? state.memoryEntry : undefined;
	const [files, setFiles] = useState(false);
	if (mode === "wide")
		return (
			<ListFrame title={t("memory.files")}>
				<MemoryColumn key={person?.id} view={view} />
			</ListFrame>
		);
	const Toggle = files ? History : FolderOpen;
	return (
		<ListFrame
			key={files ? "files" : "timeline"}
			title={files ? t("memory.files") : <div data-memory-title />}
			leading={
				files ? null : (
					<>
						<div data-memory-action />
						{view.kind === "home" ? <FileQuoteHost timeline /> : null}
					</>
				)
			}
			action={
				<IconButton aria-label={t(files ? "memory.timeline" : "memory.files")} onClick={() => setFiles(!files)}>
					<Toggle aria-hidden />
				</IconButton>
			}
		>
			{files ? (
				<MemoryColumn compact key={person?.id} view={view} />
			) : view.kind === "timeline" ? null : (
				<MemoirTimeline key={`${person?.id}:${entryId ?? ""}`} initialEntry={entryId} />
			)}
		</ListFrame>
	);
}

interface MemoryPageProps {
	view: MemoryView;
	onFileDirtyChange?: (dirty: boolean) => void;
}

export function MemoryPage(props: MemoryPageProps) {
	const chrome = useShellChrome();
	const { detail } = chrome;
	const { state } = useLocation();
	if (!detail || chrome.mode !== "mobile" || chrome.desktop || props.view.kind === "home")
		return <MemoryContent {...props} />;
	const parent = state?.memoryParent as string | undefined;
	const pages = [];
	if (parent) {
		const route = locate(parent)?.detail ?? [];
		pages.push({
			key: parent,
			base: memoryDetailParent(route) === "/memory",
			content: (
				<ShellProvider value={{ ...chrome, headerStatusHost: undefined }}>
					<MemoryContent view={readMemoryView(route[0] ?? null, route[1] ?? null)} />
				</ShellProvider>
			),
		});
	}
	pages.push({
		key: detail.path,
		base: !parent,
		content: (
			<ShellProvider value={chrome}>
				<MemoryContent {...props} />
			</ShellProvider>
		),
	});
	return <PageLayers pages={pages} active={detail.active} onBack={detail.onBack} />;
}

function MemoryContent({ view, onFileDirtyChange }: MemoryPageProps) {
	const { t } = useTranslation();
	const { mode, desktop, detail } = useShellChrome();
	const [fileActions, setFileActions] = useState<HTMLDivElement | null>(null);
	const navigate = useNavigate();
	const { state } = useLocation();
	const entryId = typeof state?.memoryEntry === "string" ? state.memoryEntry : undefined;
	const openChild = (path: string) =>
		navigate(path, mode === "mobile" && !desktop ? { state: { memoryParent: detail?.path } } : undefined);
	const person = usePerson();
	const groupName = useGroupName();
	const folders = useMemoryFolders();
	const folderName = memoryFolderNames(folders.data?.items ?? []);
	if (view.kind === "about") return <MemoryAbout key={person?.id} />;
	if (view.kind === "file")
		return (
			<PageFrame
				action={
					<>
						<FileQuoteHost />
						<div ref={setFileActions} />
					</>
				}
			>
				<MemoryFilePage
					actionHost={fileActions}
					key={`${person?.id}:${view.path}`}
					path={view.path}
					onDirtyChange={onFileDirtyChange}
					onDeleted={() => navigate(memoryFileParent(view.path))}
				/>
			</PageFrame>
		);
	if (view.kind === "group" && (mode !== "wide" || !isInlineMemoryGroup(view.group)))
		return (
			<PageFrame title={groupTitle(view.group, view.directory, groupName, folderName)}>
				<MemoryFileList
					key={`${person?.id}:${view.group}/${view.directory ?? ""}`}
					group={view.group}
					directory={view.directory}
					current={null}
					onOpen={(path) => openChild(memoryFileRoute(path))}
					onFolder={(path) => openChild(memoryFolderRoute(view.group, path))}
				/>
			</PageFrame>
		);
	if (view.kind === "timeline" || mode === "wide")
		return (
			<PageFrame
				width="full"
				title={<div data-memory-title />}
				action={
					<>
						<FileQuoteHost timeline />
						<div data-memory-action />
					</>
				}
			>
				<MemoirTimeline key={`${person?.id}:${entryId ?? ""}`} initialEntry={entryId} />
			</PageFrame>
		);
	return (
		<div className="flex flex-1 items-center justify-center">
			<EmptyState icon={<FileText />} title={t("nav.memory")} />
		</div>
	);
}
