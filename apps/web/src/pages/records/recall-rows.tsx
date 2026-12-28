import {
	AudioLines,
	BookOpen,
	ChevronDown,
	FileText,
	FolderOpen,
	Image,
	MapPin,
	MessageCircle,
	NotebookPen,
	Paperclip,
	Pin,
	SquareCheck,
} from "lucide-react";
import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { memoryFormat } from "../memory/memory-format.ts";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { messagePreview } from "../message-preview.ts";
import { dayOf, foldSteps, isDayArchive, type OpenRecord, photoCount } from "./recall-model.ts";
import { durationLabel } from "./record-time.ts";
import type { PersonalRecord } from "./records-api.ts";

const icons = {
	recording: AudioLines,
	note: NotebookPen,
	message: MessageCircle,
	place: MapPin,
	file: FileText,
	attachment: Paperclip,
	item: SquareCheck,
	memory: BookOpen,
	photo: Image,
};

export function RecordCover({ record }: { record: PersonalRecord }) {
	const image = record.attachments.find((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
	const Icon = icons[record.kind];
	return image ? (
		<MemoryThumb className="recall-cover" media={{ attachment: image, durationMs: null }} persistent={false} />
	) : (
		<span className="recall-cover" data-kind={record.kind}>
			<Icon size={19} strokeWidth={1.7} aria-hidden />
		</span>
	);
}

export function RecordRow({
	record: r,
	onOpen,
	style = "time",
}: {
	record: PersonalRecord;
	onOpen: OpenRecord;
	style?: "time" | "file" | "date";
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const when = memoryFormat.time(r.at, locale);
	const Icon = icons[r.kind];
	const timeline = style === "time";
	const images = timeline ? r.attachments.filter((a) => a.kind === "image" && a.mimeType !== "image/svg+xml") : [];
	const count = photoCount(r);
	const photoTitle = count ? t("recall.photoCount", { count }) : "";
	const kind = timeline && photoTitle ? photoTitle : t(`recall.kind.${r.kind}`);
	const date = memoryFormat.date(dayOf(r.at), locale, !r.at.startsWith(String(new Date().getFullYear())));
	const meta = [
		style === "time" ? kind : date,
		style === "date" && when,
		style === "date" && kind,
		durationLabel(r.durationMs),
		style === "file" && !count && r.attachments[0]?.name !== r.title && r.attachments[0]?.name,
		r.place,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<button className="recall-row" type="button" data-layout={style} onClick={() => onOpen(r)}>
			{timeline ? (
				<>
					<time dateTime={r.at}>{when}</time>
					<span className="recall-dot" data-kind={r.kind} />
				</>
			) : (
				<RecordCover record={r} />
			)}
			<span className="recall-summary">
				{(!images.length || (!count && (r.kind === "note" || r.kind === "message" || r.kind === "memory"))) && (
					<span>{photoTitle || (r.title ? messagePreview(r.title) || r.title : r.text || kind)}</span>
				)}
				{images.length > 0 && (
					<span className="recall-photos">
						{images.slice(0, 3).map((attachment, i) => (
							<MemoryThumb
								key={attachment.id}
								media={{ attachment, durationMs: null }}
								persistent={false}
								more={i === 2 ? images.length - 3 : 0}
							/>
						))}
					</span>
				)}
				<small>
					{timeline && <Icon size={13} strokeWidth={1.75} aria-hidden />}
					{r.pinned ? <Pin size={12} aria-label={t("recall.saved")} /> : null}
					{meta}
				</small>
			</span>
		</button>
	);
}

/** Preserve the fold opener's offset, including after collapsing from its sticky position. */
function Between({
	records,
	onOpen,
	compact,
	archive = false,
	related = false,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	compact: boolean;
	archive?: boolean;
	related?: boolean;
}) {
	const { t } = useTranslation();
	const id = useId();
	const [open, setOpen] = useState(false);
	const group = useRef<HTMLDivElement>(null);
	const origin = useRef<number | null>(null);
	useLayoutEffect(() => {
		const wrap = group.current;
		const scroll = wrap?.closest<HTMLElement>("[data-frame-scroll]");
		if (!wrap || !scroll || origin.current === null) return;
		const offset = wrap.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
		scroll.scrollTop += offset - (open ? Math.min(origin.current, scroll.clientHeight * 0.45) : origin.current);
		if (!open) origin.current = null;
	}, [open]);
	function toggle() {
		const wrap = group.current;
		const scroll = wrap?.closest<HTMLElement>("[data-frame-scroll]");
		if (!open && wrap && scroll) origin.current = wrap.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
		setOpen(!open);
	}
	const counts = new Map<PersonalRecord["kind"], number>();
	if (archive) for (const r of records) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
	return (
		<div className="recall-fold" data-archive={archive || undefined} ref={group}>
			<button type="button" onClick={toggle} aria-expanded={open} aria-controls={id}>
				<span>
					{archive ? (
						<>
							<FolderOpen size={15} aria-hidden />
							{related && t("recall.related")}
							{Array.from(counts, ([kind, count]) => `${t(`recall.kind.${kind}`)} ${count}`).join(" · ")}
						</>
					) : open ? (
						t("recall.fold")
					) : (
						t("recall.more", { count: records.length })
					)}
					<ChevronDown size={14} aria-hidden />
				</span>
			</button>
			<div id={id}>
				{open &&
					records.map((r) => <RecordRow key={r.id} record={r} onOpen={onOpen} style={compact ? "date" : "time"} />)}
			</div>
		</div>
	);
}

export function FoldedRows({
	records,
	onOpen,
	compact = false,
	expanded = false,
	related,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	compact?: boolean;
	expanded?: boolean;
	related?: Map<string, PersonalRecord[]>;
}) {
	return (expanded ? records : foldSteps(records, compact)).map((row) =>
		Array.isArray(row) ? (
			<Between key={row[0]?.id} records={row} compact={compact} onOpen={onOpen} />
		) : (
			<Fragment key={row.id}>
				<RecordRow record={row} onOpen={onOpen} style={compact ? "date" : "time"} />
				{row.meetingId && related?.has(row.meetingId) && (
					<Between records={related.get(row.meetingId) ?? []} onOpen={onOpen} archive related compact={false} />
				)}
			</Fragment>
		),
	);
}

export function TimelineDay({
	records,
	onOpen,
	searching,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	searching: boolean;
}) {
	if (searching) return <FoldedRows records={records} onOpen={onOpen} expanded />;
	const main = records.filter((r) => !isDayArchive(r));
	const meetingIds = new Set(main.map((r) => r.meetingId).filter(Boolean));
	const related = new Map<string, PersonalRecord[]>();
	const archive = records.filter(isDayArchive).filter((r) => {
		const key = r.sourceMeetingId;
		if (!key || !meetingIds.has(key)) return true;
		const group = related.get(key);
		if (group) group.push(r);
		else related.set(key, [r]);
		return false;
	});
	return (
		<>
			<FoldedRows records={main} onOpen={onOpen} related={related} />
			{archive.length > 0 && <Between records={archive} onOpen={onOpen} archive compact={false} />}
		</>
	);
}
