import { fileType } from "@yonder/chat-model";
import type { Attachment } from "@yonder/protocol";
import { IconButton, Menu, Spinner } from "@yonder/ui-components";
import {
	ArrowDownWideNarrow,
	ArrowUpRight,
	ArrowUpWideNarrow,
	AudioLines,
	createLucideIcon,
	Download,
	Ellipsis,
	FileText,
	FolderOpen,
	Image,
	Link2,
	Play,
	Video,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ShareGlyph } from "../../features/shared/action-glyphs.ts";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { shareNatively } from "../../lib/external-share.ts";
import { AttachmentPreview, downloadAttachment } from "../../preview/attachment-preview.tsx";
import { useAttachmentBlob } from "../../preview/use-attachment-blob.ts";
import { memoryFormat, timelineOrder } from "../memory/memory-format.ts";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { dayOf, type FileType, fileTypes, type OpenRecord } from "./recall-model.ts";
import { durationLabel } from "./record-time.ts";
import type { PersonalRecord } from "./records-api.ts";
import "./recall-files.css";

export function FileToolbar({
	type,
	choose,
	ascending,
	toggle,
}: {
	type: FileType;
	choose: (type: FileType) => void;
	ascending: boolean;
	toggle: () => void;
}) {
	const { t } = useTranslation();
	const Sort = ascending ? ArrowUpWideNarrow : ArrowDownWideNarrow;
	return (
		<>
			<div className="files-heading" data-links={type === "links"}>
				<h1>{t("recall.files")}</h1>
				<button type="button" className="recall-action" aria-pressed={type === "links"} onClick={() => choose("links")}>
					<Link2 size={16} />
					{t("recall.links")}
				</button>
				<Link className="recall-action" to="/memory?view=folders">
					<FolderOpen size={16} />
					{t("recall.openFolders")}
				</Link>
			</div>
			<div className="files-tools">
				<div className="files-filters">
					{fileTypes.map(
						(f) =>
							f !== "links" && (
								<button key={f} type="button" aria-pressed={type === f} onClick={() => choose(f)}>
									{t(f === "recent" ? "recall.allFiles" : `recall.${f}`)}
								</button>
							),
					)}
				</div>
				<button type="button" className="files-time" onClick={toggle} aria-pressed={ascending}>
					<Sort size={18} />
					{t("recall.fileTime")}
				</button>
			</div>
		</>
	);
}

type Entry = { record: PersonalRecord; file?: Attachment; name: string; category: FileType; day: string };
function categoryOf(file: Attachment): FileType {
	if (file.kind === "image" || /^image\//i.test(file.mimeType)) return "image";
	if (/^video\//i.test(file.mimeType)) return "video";
	if (file.kind === "audio" || /^audio\//i.test(file.mimeType)) return "audio";
	// Match the records query when a single result contains several different file types.
	return /^(text\/|application\/(pdf|msword|vnd\.|rtf|json))/i.test(file.mimeType) ||
		/\.(pdf|docx?|xlsx?|pptx?|md|txt|csv|pages)$/i.test(file.name)
		? "docs"
		: "other";
}

function entriesFor(records: PersonalRecord[], type: FileType, ascending: boolean) {
	const entries: Entry[] = [];
	for (const record of records) {
		const day = dayOf(record.at);
		if (type === "links" || !record.attachments.length) {
			const category = record.meetingId
				? "audio"
				: record.path
					? "docs"
					: record.kind === "photo"
						? "image"
						: record.url
							? "links"
							: "other";
			if (type === "recent" || type === category || type === "links")
				entries.push({
					day,
					record,
					category,
					name: record.path?.split("/").at(-1) || record.title || record.url || "",
				});
			continue;
		}
		for (const file of record.attachments) {
			const category = categoryOf(file);
			if (type === "recent" || category === type) entries.push({ record, file, day, category, name: file.name });
		}
	}
	return entries.sort(
		(a, b) =>
			(ascending ? 1 : -1) * (a.day.localeCompare(b.day) || timelineOrder(a.record.at) - timelineOrder(b.record.at)),
	);
}

function bytes(size: number) {
	const unit = Math.min(3, Math.floor(Math.log2(Math.max(1, size)) / 10));
	return `${Number((size / 1024 ** unit).toFixed(1))} ${["B", "KB", "MB", "GB"][unit]}`;
}

const Pdf = createLucideIcon("Pdf", [
	["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6", key: "page" }],
	["path", { d: "M9 17c2-3 4-9 2-9-2 0 1 7 5 8 3 0 0-3-5-1s-4 5-2 2", key: "mark" }],
]);
const Sheet = createLucideIcon("Sheet", [
	[
		"path",
		{
			d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M4 10h16M4 14h16M4 18h16M10 10v12",
			key: "table",
		},
	],
]);
function FileIcon({ entry }: { entry: Entry }) {
	const { file, category, name } = entry;
	const kind = fileType(name, file?.mimeType);
	const media = category === "image" || category === "video";
	const Icon =
		category === "audio"
			? AudioLines
			: category === "links"
				? Link2
				: category === "image"
					? Image
					: category === "video"
						? Video
						: kind === "spreadsheet"
							? Sheet
							: kind === "pdf"
								? Pdf
								: FileText;
	return (
		<span className="files-icon" data-kind={category === "docs" ? kind : category} aria-hidden>
			<Icon size={28} strokeWidth={1.5} />
			{file && media && file.mimeType !== "image/svg+xml" && (
				<MemoryThumb media={{ attachment: file, durationMs: null }} persistent={false} />
			)}
			{category === "video" && <Play className="files-play" size={16} fill="currentColor" />}
		</span>
	);
}

function AttachmentRow({ file, onSource, children }: { file: Attachment; onSource: () => void; children: ReactNode }) {
	const { t } = useTranslation();
	const name = file.name;
	const { load, blob, error } = useAttachmentBlob(file, "original", false);
	const [preview, setPreview] = useState(false);
	const [busy, setBusy] = useState(false);
	const notice = useAppNotice();
	const label = `${t("records.more")} · ${name}`;
	async function run(id: string) {
		if (id === "source") return onSource();
		if (id === "preview") {
			setPreview(true);
			void load();
			return;
		}
		setBusy(true);
		try {
			const content = await load();
			if (!content) throw new Error();
			if (id === "download") downloadAttachment({ ...file, blob: content });
			else await shareNatively({ files: [new File([content], name, { type: file.mimeType })] });
		} catch {
			notice({ key: file.id, tone: "error", text: t("recall.fileFailed") });
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			<button type="button" className="files-open" title={name} onClick={() => void run("preview")}>
				{children}
			</button>
			<button type="button" className="files-source" onClick={onSource}>
				{t("recall.sourceRecord")}
				<ArrowUpRight size={17} />
			</button>
			<Menu
				label={label}
				items={[
					{ id: "source", label: t("recall.sourceRecord"), icon: <ArrowUpRight /> },
					{ id: "download", label: t("landingPage.nav.download"), icon: <Download /> },
					...(typeof navigator.share === "function"
						? [{ id: "share", label: t("recall.shareFile"), icon: <ShareGlyph /> }]
						: []),
				]}
				onSelect={(id) => void run(id)}
				trigger={(props) => (
					<IconButton {...props} aria-label={label} disabled={busy}>
						{busy ? <Spinner /> : <Ellipsis />}
					</IconButton>
				)}
			/>
			{preview && (
				<AttachmentPreview
					file={{ ...file, blob }}
					pending={
						error ? (
							<button type="button" onClick={() => void load()}>
								{t("app.retry")}
							</button>
						) : (
							<Spinner />
						)
					}
					onClose={() => setPreview(false)}
				/>
			)}
		</>
	);
}

function FileRow({ entry, onOpen }: { entry: Entry; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const { record, file, category, name } = entry;
	const open = () => onOpen(record);
	const duration =
		(category === "audio" || category === "video") &&
		record.attachments.length <= 1 &&
		durationLabel(record.durationMs);
	const meta = [duration, file && bytes(file.size), memoryFormat.time(record.at, i18n.language)]
		.filter(Boolean)
		.join(" · ");
	const content = (
		<>
			<FileIcon entry={entry} />
			<span className="files-info">
				<span>{name || t(`recall.kind.${record.kind}`)}</span>
				{meta && <small>{meta}</small>}
			</span>
		</>
	);
	return (
		<div className="files-row">
			{file ? (
				<AttachmentRow file={file} onSource={open}>
					{content}
				</AttachmentRow>
			) : (
				<>
					<button type="button" className="files-open" onClick={open}>
						{content}
					</button>
					<Menu
						label={t("records.more")}
						items={[{ id: "source", label: t("recall.sourceRecord"), icon: <ArrowUpRight /> }]}
						onSelect={open}
						trigger={(props) => (
							<IconButton {...props} aria-label={t("records.more")}>
								<Ellipsis />
							</IconButton>
						)}
					/>
				</>
			)}
		</div>
	);
}

export function FileList({
	records,
	type,
	ascending,
	onOpen,
	hasMore,
}: {
	records: PersonalRecord[];
	type: FileType;
	ascending: boolean;
	onOpen: OpenRecord;
	hasMore: boolean;
}) {
	const { t, i18n } = useTranslation();
	const entries = useMemo(() => entriesFor(records, type, ascending), [records, type, ascending]);
	const year = String(new Date().getFullYear());
	if (!entries.length)
		return <div className="recall-status">{t(hasMore ? "recall.noLoadedFiles" : "recall.noMatches")}</div>;
	return entries.map((entry, index) => (
		<div className="files-entry" key={JSON.stringify([entry.record.id, entry.file?.id])}>
			{entries[index - 1]?.day !== entry.day && (
				<h2>{memoryFormat.date(entry.day, i18n.language, !entry.day.startsWith(year))}</h2>
			)}
			<FileRow entry={entry} onOpen={onOpen} />
		</div>
	));
}
