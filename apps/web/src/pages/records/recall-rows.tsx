import {
	AudioLines,
	Bookmark,
	BookOpen,
	ChevronDown,
	ChevronRight,
	FileText,
	Image,
	MapPin,
	MessageCircle,
	NotebookPen,
	Paperclip,
	Pin,
	SquareCheck,
} from "lucide-react";
import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { memoryFormat } from "../memory/memory-format.ts";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { messagePreview } from "../message-preview.ts";
import { MomentPhotos, recordPhotos } from "./recall-gallery.tsx";
import {
	channelName,
	type Day,
	dayOf,
	foldSteps,
	isConnectorThread,
	type Moment,
	type OpenRecord,
	photoCount,
	sourceLabel,
} from "./recall-model.ts";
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
	event: BookOpen,
	photo: Image,
};

function RecordMark({ record: r }: { record: PersonalRecord }) {
	const { t } = useTranslation();
	if (r.pinned) return <Pin size={12} aria-label={t("records.isPinned")} />;
	return r.saved ? <Bookmark size={12} fill="currentColor" aria-label={t("recall.saved")} /> : null;
}

export function RecordCover({ record }: { record: PersonalRecord }) {
	const image = record.attachments.find((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
	const Icon = isConnectorThread(record) ? MessageCircle : icons[record.kind];
	return image ? (
		<MemoryThumb className="recall-cover" media={{ attachment: image, durationMs: null }} persistent={false} />
	) : (
		<span className="recall-cover" data-kind={record.kind}>
			<Icon size={19} strokeWidth={1.7} aria-hidden />
		</span>
	);
}

function RecordRow({ record: r, onOpen }: { record: PersonalRecord; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const when = memoryFormat.time(r.at, locale);
	const count = photoCount(r);
	const kind = sourceLabel(r, t, locale);
	const source = r.recordSource ? kind : undefined;
	const date = memoryFormat.date(dayOf(r.at), locale, !r.at.startsWith(String(new Date().getFullYear())));
	const meta = [
		date,
		when,
		!source && kind,
		r.sourceMeetingId && t("recall.related"),
		durationLabel(r.durationMs),
		r.place,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<button className="recall-row" type="button" data-layout="date" onClick={() => onOpen(r)}>
			<RecordCover record={r} />
			<span className="recall-summary">
				<span>{count ? t("recall.photoCount", { count }) : messagePreview(r.title) || r.title || r.text || kind}</span>
				<small data-record-source={source ? true : undefined}>
					<span>
						<RecordMark record={r} />
						{meta}
					</span>
					{source && <span>{source}</span>}
				</small>
			</span>
		</button>
	);
}

export const ReturningRecord = createContext<string | undefined>(undefined);

/** Preserve the fold opener's offset, including after collapsing from its sticky position. */
function useFold(records?: PersonalRecord[]) {
	const id = useId();
	const returning = useContext(ReturningRecord);
	const [open, setOpen] = useState(() => !!returning && !!records?.some((r) => r.id === returning));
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
	return { id, group, open, toggle };
}

export function Between({
	records,
	onOpen,
	archive,
	days,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	archive?: boolean;
	days?: number;
}) {
	const { t } = useTranslation();
	const { id, group, open, toggle } = useFold(records);
	const label = days
		? t("recall.moreDays", { count: days })
		: archive
			? t("recall.otherSources", { count: records.length })
			: t("recall.more", { count: records.length });
	return (
		<div className="recall-fold" data-archive={archive || undefined} ref={group}>
			<button type="button" onClick={toggle} aria-expanded={open} aria-controls={id}>
				<span>
					{open ? t(archive ? "recall.closeSources" : "recall.fold") : label}
					<ChevronDown size={14} aria-hidden />
				</span>
			</button>
			<div id={id}>{open && records.map((r) => <RecordRow key={r.id} record={r} onOpen={onOpen} />)}</div>
		</div>
	);
}

export function FoldedRows({
	records,
	onOpen,
	compact = false,
	expanded = false,
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	compact?: boolean;
	expanded?: boolean;
}) {
	return (expanded ? records : foldSteps(records, compact)).map((row) =>
		Array.isArray(row) ? (
			<Between key={row[0]?.id} records={row} onOpen={onOpen} />
		) : (
			<RecordRow key={row.id} record={row} onOpen={onOpen} />
		),
	);
}

function timeRange(r: PersonalRecord, until: string | undefined, locale: string) {
	const start = memoryFormat.time(r.at, locale);
	if (!start || !until || until.length === 10 || Date.parse(until) <= Date.parse(r.at)) return start;
	const end = memoryFormat.time(until, locale);
	if (dayOf(r.at) !== dayOf(until)) return `${start}–${memoryFormat.date(dayOf(until), locale, false)} ${end}`;
	return start === end ? start : `${start}–${end}`;
}

function MomentRow({ moment, onOpen }: { moment: Moment; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const { record: r, records, during } = moment;
	const when = timeRange(r, moment.until, i18n.language);
	const audio = moment.recording;
	const sameRange =
		audio &&
		moment.until &&
		audio.endsAt &&
		Date.parse(r.at) === Date.parse(audio.at) &&
		Date.parse(moment.until) === Date.parse(audio.endsAt);
	const audioRange = audio && !sameRange ? timeRange(audio, audio.endsAt, i18n.language) : "";
	const images = records.reduce((n, row) => n + recordPhotos(row).length, 0);
	const count = images || photoCount(r);
	const source = sourceLabel(r, t, i18n.language);
	const title = photoCount(r) ? "" : messagePreview(r.title) || r.title || r.text;
	const caption = [
		r.kind !== "photo" || r.connector ? source : "",
		count ? t("recall.photoCount", { count }) : "",
		r.place,
	]
		.filter(Boolean)
		.join(" · ");
	const Icon = isConnectorThread(r) ? MessageCircle : icons[r.kind];
	return (
		<article className="recall-moment" data-during={during || undefined}>
			<button type="button" onClick={() => onOpen(r)}>
				<span className="recall-stamp">
					{when && (
						<time data-range={when.includes("–") || undefined} dateTime={r.at}>
							{when}
						</time>
					)}
					{during && <small>{t("recall.during")}</small>}
					<span>
						<Icon size={14} strokeWidth={1.7} aria-hidden />
						{caption}
					</span>
					<RecordMark record={r} />
				</span>
				{title && <span className="recall-moment-title">{title}</span>}
				{r.kind === "recording" && r.durationMs && !moment.until ? <small>{durationLabel(r.durationMs)}</small> : null}
				{!images && count > 0 && <small>{t("recall.missing")}</small>}
			</button>
			{images > 0 && <MomentPhotos records={records} onOpen={onOpen} />}
			{audio && (
				<button type="button" className="recall-related-audio" onClick={() => onOpen(audio)}>
					<AudioLines size={16} aria-hidden />
					{t(sameRange ? "recall.replay" : "recall.relatedAudio")}
					<span>{audioRange || durationLabel(audio.durationMs)}</span>
					<ChevronRight size={14} aria-hidden />
				</button>
			)}
		</article>
	);
}

function ChannelRow({ moments, onOpen }: { moments: Moment[]; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const { id, group, open, toggle } = useFold();
	const latest = moments[0];
	if (!latest) return null;
	const r = latest.record;
	const when = memoryFormat.time(r.at, i18n.language);
	const Icon = moments.every((m) => isConnectorThread(m.record)) ? MessageCircle : BookOpen;
	return (
		<>
			<div className="recall-moment" ref={group}>
				<button
					type="button"
					className="recall-channel"
					onClick={toggle}
					aria-expanded={open}
					aria-controls={open ? id : undefined}
				>
					<span className="recall-stamp">
						{when && <time dateTime={r.at}>{when}</time>}
						<span className="recall-channel-name">
							<Icon size={14} strokeWidth={1.7} aria-hidden />
							{channelName(r, i18n.language) || t("recall.connector")}
						</span>
						<small>
							{t("recall.channelCount", { count: moments.length })}
							<ChevronDown size={14} aria-hidden />
						</small>
					</span>
				</button>
			</div>
			{open && (
				<div id={id} className="recall-channel-items">
					{moments.map((moment) => (
						<MomentRow key={moment.record.id} moment={moment} onOpen={onOpen} />
					))}
				</div>
			)}
		</>
	);
}

export function TimelineDay({ day, onOpen }: { day: Day; onOpen: OpenRecord }) {
	return (
		<>
			<div className="recall-axis">
				{day.rows.map((row) =>
					"channel" in row ? (
						<ChannelRow key={row.channel} moments={row.moments} onOpen={onOpen} />
					) : (
						<MomentRow key={row.record.id} moment={row} onOpen={onOpen} />
					),
				)}
			</div>
			{day.archive.length > 0 && <Between records={day.archive} onOpen={onOpen} archive />}
		</>
	);
}
