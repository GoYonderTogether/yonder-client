import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ConfirmDialog, TabIcon } from "@yonder/ui-shell";
import { AudioLines, Camera, ChevronDown, ChevronRight, ChevronUp, MapPin, Pin, Plus } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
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
		day: "numeric",
		...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }),
	});
	return (
		<h2 className="record-date">
			<time dateTime={dateKey(date)}>
				<strong>{label || name}</strong>
				<span>
					{label && `${name} · `}
					{date.toLocaleDateString(i18n.language, { weekday: "short" })}
				</span>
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
type EntryMenu = (record: PersonalRecord) => ReactNode;

function Entry({
	activeTag,
	record: r,
	onOpen,
	menu,
}: {
	activeTag: string;
	record: PersonalRecord;
	onOpen: OpenRecord;
	menu?: EntryMenu | undefined;
}) {
	const { t, i18n } = useTranslation();
	const tags = activeTag ? r.tags.filter((tag) => tag !== activeTag) : r.tags;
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
	const showSourceTime = differentDay || (!!r.savedAt && wallTime(r.savedAt) !== wallTime(r.at));
	const time = differentDay ? sourceTime(r.at, i18n.language, t, r.kind !== "photo") : wallTime(r.at);
	const when = recording
		? t("records.sourceAudio", { time })
		: r.kind === "photo"
			? t("records.sourcePhoto", { time })
			: time;
	const captionRef = useRef<HTMLSpanElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [overflow, setOverflow] = useState(false);
	useLayoutEffect(() => {
		const node = captionRef.current;
		if (!node || !caption || !(inline || hasText)) return;
		const measure = () => {
			const limit = 5 * Number.parseFloat(getComputedStyle(node).lineHeight);
			setOverflow(node.scrollHeight > limit + 1);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, [caption, inline, hasText]);
	const source = !note && !recording && r.kind !== "photo" ? sourceLabel(r, t, i18n.language) : "";
	const captionNode =
		note && caption && (inline || hasText) ? (
			<span ref={captionRef} className="record-caption" data-expanded={expanded || undefined}>
				{inline ? <RecordInline text={caption} /> : caption}
			</span>
		) : null;
	return (
		<article className="record-entry">
			<button
				type="button"
				className="record-clock"
				onClick={() => onOpen(r)}
				aria-label={wallTime(r.savedAt ?? r.at) || t("records.detail")}
			>
				<time dateTime={r.savedAt ?? r.at}>{wallTime(r.savedAt ?? r.at)}</time>
			</button>
			<div className="record-body">
				<button type="button" className="record-open" aria-label={recordTitle(r, t)} onClick={() => onOpen(r)}>
					{!inline && captionNode}
					{hasText && !note && <span className="record-name">{caption}</span>}
					{excerpt && <span className="record-excerpt">{excerpt}</span>}
					{recording && (
						<span className="record-duration">
							<AudioLines aria-hidden size={17} />
							{durationLabel(r.durationMs) || t("records.recording")}
							<ChevronRight size={15} aria-hidden />
						</span>
					)}
				</button>
				{inline && captionNode}
				{captionNode && overflow && (
					<button
						type="button"
						className="record-toggle"
						aria-expanded={expanded}
						onClick={() => {
							if (expanded) {
								const node = captionRef.current;
								const scroll = node?.closest<HTMLElement>("[data-frame-scroll]");
								if (node && scroll && node.getBoundingClientRect().top < scroll.getBoundingClientRect().top)
									node.scrollIntoView({ block: "start" });
							}
							setExpanded(!expanded);
						}}
					>
						{t(expanded ? "records.collapse" : "recall.expand")}
					</button>
				)}
				<RecordMedia record={r} feed />
				{(!!place || !!source || showSourceTime || tags.length > 0) && (
					<footer className="record-meta">
						{(source || showSourceTime) && (
							<button type="button" onClick={() => onOpen(r)}>
								{showSourceTime && <time dateTime={r.at}>{when}</time>}
								{source && <span>{source}</span>}
							</button>
						)}
						{tags.map((tag) => (
							<FeedTag key={tag} name={tag} />
						))}
						{place && (
							<button type="button" className="record-place" onClick={() => onOpen(r)}>
								<MapPin aria-hidden size={14} />
								{place}
							</button>
						)}
					</footer>
				)}
			</div>
			{note && menu && <div className="record-options">{menu(r)}</div>}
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
								notice({
									tone: "success",
									key: r.id,
									text: t(r.schedule ? "records.unpinned" : "records.unpinnedAndKept"),
								});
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
	const { t } = useTranslation();
	const photo = useRef<HTMLInputElement>(null);
	return (
		<div className="record-blank">
			<TabIcon tab="memory" />
			<h2>{t("records.first")}</h2>
			<p>{t("records.firstHint")}</p>
			<div className="record-blank-actions">
				<button type="button" onClick={() => onAdd()}>
					<Plus size={19} aria-hidden />
					{t("records.add")}
				</button>
				<IconButton
					aria-label={t("records.addPhoto")}
					title={t("records.addPhoto")}
					onClick={() => photo.current?.click()}
				>
					<Camera />
				</IconButton>
			</div>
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
	activeTag = "",
	pinsInSidebar = false,
	menu,
	page,
	onOpen,
	onAdd,
}: {
	activeTag?: string;
	pinsInSidebar?: boolean;
	menu?: EntryMenu;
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
							<Entry activeTag={activeTag} menu={menu} key={r.id} record={r} onOpen={onOpen} />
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
