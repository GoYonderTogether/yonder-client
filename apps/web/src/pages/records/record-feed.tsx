import { Avatar, Button, IconButton, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { AudioLines, Camera, ChevronDown, ChevronRight, ChevronUp, MapPin, Pin } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { revealPageOnce } from "../../app/page-reveal.ts";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { documentPreview } from "../message-preview.ts";
import { useLongPress } from "../use-long-press.ts";
import { RecordMedia } from "./recall-media.tsx";
import { sourceLabel } from "./recall-model.ts";
import { RecordInline } from "./record-inline.tsx";
import { recordPinChange } from "./record-marks.ts";
import { pinPreview, recordTitle } from "./record-preview.ts";
import { dateKey, durationLabel, groupRecords, recordDate, sourceTime, wallTime } from "./record-time.ts";
import { type PersonalRecord, useRecordActions, type useRecords } from "./records-api.ts";

type OpenRecord = (record: PersonalRecord) => void;

function Day({ date }: { date: Date }) {
	const { t, i18n } = useTranslation();
	const today = new Date();
	const yesterday = new Date(today);
	yesterday.setDate(today.getDate() - 1);
	const label =
		dateKey(today) === dateKey(date)
			? t("records.today")
			: dateKey(yesterday) === dateKey(date)
				? t("records.yesterday")
				: "";
	const name = date.toLocaleDateString(i18n.language, {
		month: "short",
		...(today.getFullYear() !== date.getFullYear() && { year: "numeric" }),
	});
	return (
		<h2 className="record-date">
			<time dateTime={dateKey(date)} title={date.toLocaleDateString(i18n.language, { dateStyle: "full" })}>
				{label ? (
					<strong>{label}</strong>
				) : (
					<>
						<b>{date.getDate()}</b>
						<span>{name}</span>
					</>
				)}
			</time>
		</h2>
	);
}

function FeedTag({ name }: { name: string }) {
	const owner = usePerson()?.id;
	return (
		<Link to="/memory" state={{ recordTag: { owner, name } }}>
			#{name}
		</Link>
	);
}
function Entry({ record: r, onOpen }: { record: PersonalRecord; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const text = r.text?.trim();
	const note = r.kind === "note";
	const recording = r.kind === "recording";
	const originalImage = r.attachments.some((a) => a.kind === "image");
	const caption = note
		? text
		: r.kind === "photo" || (originalImage && r.title === r.attachments[0]?.name)
			? undefined
			: r.title;
	const place =
		r.place ||
		(r.location && !caption && !originalImage ? `${r.location.lat.toFixed(4)}, ${r.location.lng.toFixed(4)}` : "");
	const inline = note && !!caption && /https?:\/\//i.test(caption);
	const hasText = !!caption && !inline && caption !== r.url;
	const excerpt =
		text && !note && !recording && text !== r.title && (!originalImage || r.kind === "attachment")
			? documentPreview((text.startsWith(r.title) ? text.slice(r.title.length) : text).trim().slice(0, 1600))
			: undefined;
	const differentDay = r.savedAt && dateKey(recordDate(r.at)) !== dateKey(recordDate(r.savedAt));
	const time = differentDay ? sourceTime(r.at, i18n.language, t, r.kind !== "photo") : wallTime(r.at);
	const when = recording
		? t("records.sourceAudio", { time })
		: r.kind === "photo"
			? t("records.sourcePhoto", { time })
			: time;
	return (
		<article className="record-entry">
			<button type="button" className="record-open" aria-label={recordTitle(r, t)} onClick={() => onOpen(r)}>
				{hasText && <span className={note ? "record-caption" : "record-name"}>{caption}</span>}
				{excerpt && <span className="record-excerpt">{excerpt}</span>}
				{recording && (
					<span className="record-duration">
						<AudioLines aria-hidden size={17} />
						{durationLabel(r.durationMs) || t("records.recording")}
						<ChevronRight size={15} aria-hidden />
					</span>
				)}
			</button>
			{inline && (
				<div className="record-caption">
					<RecordInline text={caption} />
				</div>
			)}
			<RecordMedia record={r} />
			{place && (
				<button type="button" className="record-place" onClick={() => onOpen(r)}>
					<MapPin aria-hidden size={14} />
					{place}
				</button>
			)}
			<footer className="record-meta">
				<button type="button" onClick={() => onOpen(r)}>
					{when && <time dateTime={r.at}>{when}</time>}
					{!note && !recording && r.kind !== "photo" ? <span>{sourceLabel(r, t)}</span> : null}
				</button>
				{r.tags.map((tag) => (
					<FeedTag key={tag} name={tag} />
				))}
			</footer>
		</article>
	);
}

function PinnedRecord({ record: r, onOpen }: { record: PersonalRecord; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	const { change } = useRecordActions();
	const [unpin, setUnpin] = useState(false);
	const notice = useAppNotice();
	const { handlers, pressed } = useLongPress(() => setUnpin(true));
	const title = recordTitle(r, t);
	const { paragraph, items } = pinPreview(r);
	const updated = r.updatedAt && sourceTime(r.updatedAt, i18n.language, t, false);
	return (
		<>
			<button
				type="button"
				className="record-pin"
				data-pressed={pressed || undefined}
				{...handlers}
				onClick={() => onOpen(r)}
			>
				<span className="record-pin-title">
					<Pin aria-hidden size={15} />
					<strong>{title}</strong>
					{updated && <time dateTime={r.updatedAt}>{t("records.updated", { time: updated })}</time>}
				</span>
				{items && (
					<span className="record-items">
						{items.map((value) => (
							<span key={value}>{value}</span>
						))}
					</span>
				)}
				{paragraph && <span className="record-excerpt">{paragraph}</span>}
			</button>
			{unpin && (
				<ConfirmDialog
					open
					title={t("records.unpin")}
					body={title}
					confirmLabel={t("records.unpin")}
					cancelLabel={t("app.cancel")}
					closeLabel={t("app.close")}
					backLabel={t("app.back")}
					busy={change.isPending}
					error={change.isError ? t("records.failed") : null}
					onCancel={() => setUnpin(false)}
					onConfirm={() =>
						change.mutate(recordPinChange(r, false), {
							onSuccess: () => {
								setUnpin(false);
								notice({ key: r.id, text: t(r.schedule ? "records.unpinned" : "records.unpinnedAndKept") });
							},
						})
					}
				/>
			)}
		</>
	);
}

function Pinned({ records, onOpen }: { records: PersonalRecord[]; onOpen: OpenRecord }) {
	const [showAll, setAll] = useState(false);
	const { t } = useTranslation();
	const More = showAll ? ChevronUp : ChevronDown;
	return (
		<section className="record-pins" aria-label={t("records.pinned")}>
			{records.slice(0, showAll ? records.length : 1).map((r) => (
				<PinnedRecord key={r.id} record={r} onOpen={onOpen} />
			))}
			{records.length > 1 && (
				<button type="button" className="record-expand" onClick={() => setAll(!showAll)}>
					{showAll ? t("records.collapse") : t("records.pinnedCount", { count: records.length - 1 })}
					<More size={14} aria-hidden />
				</button>
			)}
		</section>
	);
}

type AddRecord = (files?: File[]) => void;

function FirstEntry({ onAdd }: { onAdd: AddRecord }) {
	const person = usePerson();
	const { t } = useTranslation();
	const photo = useRef<HTMLInputElement>(null);
	return (
		<div className="record-blank">
			<button type="button" aria-label={t("records.add")} onClick={() => onAdd()}>
				{person && <Avatar size={36} src={person.avatarUrl} name={person.displayName} />}
				<span>{t("records.placeholder")}</span>
			</button>
			<IconButton
				aria-label={t("records.addPhoto")}
				title={t("records.addPhoto")}
				onClick={() => photo.current?.click()}
			>
				<Camera />
			</IconButton>
			<input
				ref={photo}
				type="file"
				accept="image/*,video/*"
				multiple
				hidden
				onChange={(e) => {
					if (e.target.files?.length) onAdd(Array.from(e.target.files));
					e.target.value = "";
				}}
			/>
		</div>
	);
}

function revealRecords(node: HTMLDivElement | null) {
	revealPageOnce("memory", node);
}

export function RecordFeed({
	pinsInSidebar = false,
	page,
	onOpen,
	onAdd,
}: {
	pinsInSidebar?: boolean;
	page: ReturnType<typeof useRecords>;
	onOpen: OpenRecord;
	onAdd: AddRecord;
}) {
	const { t } = useTranslation();
	const { pins, days } = groupRecords(page.records);
	if (page.isPending)
		return (
			<div className="record-status">
				<Spinner />
			</div>
		);
	if (page.isError && !page.records.length)
		return (
			<div className="record-status">
				{t("recall.loadError")}
				<Button onClick={() => void page.refetch()}>{t("app.retry")}</Button>
			</div>
		);
	return (
		<div ref={revealRecords} className="record-feed">
			{pins.length > 0 && (!pinsInSidebar || !days.length) && <Pinned records={pins} onOpen={onOpen} />}
			{!page.records.length && <FirstEntry onAdd={onAdd} />}
			{days.map((day) => (
				<section className="record-day" key={day.key}>
					<Day date={day.date} />
					<div>
						{day.entries.map((r) => (
							<Entry key={r.id} record={r} onOpen={onOpen} />
						))}
					</div>
				</section>
			))}
			{page.hasNextPage && (
				<button
					type="button"
					disabled={page.isFetchingNextPage}
					className="record-expand"
					onClick={() => void page.fetchNextPage()}
				>
					{t(page.isFetchNextPageError ? "app.retry" : "records.moreNotes")}
				</button>
			)}
		</div>
	);
}
