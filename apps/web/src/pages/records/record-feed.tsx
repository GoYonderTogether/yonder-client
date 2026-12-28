import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { useSidePanel } from "@yonder/ui-shell";
import {
	ArrowUpRight,
	AudioLines,
	ChevronDown,
	ChevronRight,
	ChevronUp,
	History,
	MapPin,
	Pin,
	Plus,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { documentPreview } from "../message-preview.ts";
import { SchedulePanel } from "../schedule-panel.tsx";
import { RecordMedia } from "./recall-media.tsx";
import { originalAction, useOpenOriginal } from "./recall-original.tsx";
import { FirstRecord } from "./record-first.tsx";
import { pinPreview, recordTitle } from "./record-preview.ts";
import {
	dateKey,
	durationLabel,
	groupRecords,
	recordDate,
	scheduleLabel,
	sourceTime,
	wallTime,
} from "./record-time.ts";
import { type PersonalRecord, useRecords } from "./records-api.ts";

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
	const hasText = !!caption && caption !== r.url;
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
					{!note && !recording && r.kind !== "photo" ? <span>{t(`recall.kind.${r.kind}`)}</span> : null}
					{r.tags.slice(0, 2).map((tag) => (
						<span key={tag}>#{tag}</span>
					))}
				</button>
			</footer>
		</article>
	);
}

function Pinned({ records, onOpen, onPick }: { records: PersonalRecord[]; onOpen: OpenRecord; onPick: () => void }) {
	const [showAll, setAll] = useState(false);
	const { t, i18n } = useTranslation();
	const original = useOpenOriginal();
	const side = useSidePanel();
	const More = showAll ? ChevronUp : ChevronDown;
	return (
		<section className="record-pins">
			<header>
				<span>
					<Pin size={14} aria-hidden />
					{t("records.pinned")}
				</span>
				<IconButton aria-label={t("records.manage")} onClick={onPick}>
					<Plus />
				</IconButton>
			</header>
			{records.slice(0, showAll ? records.length : 1).map((r) => {
				const openOriginal = originalAction(r);
				const touched = r.updatedAt || r.at;
				const state = r.kind === "item" && r.state ? t(`records.state.${r.state}`, { defaultValue: "" }) : "";
				const frequency = scheduleLabel(r.schedule, t);
				const label = sourceTime(touched, i18n.language, t);
				const scheduleId = r.id.slice(r.id.indexOf(":") + 1);
				const title = recordTitle(r, t);
				const { paragraph, items } = pinPreview(r);
				return (
					<div className="record-pin" key={r.id}>
						<button type="button" onClick={() => onOpen(r)}>
							<strong>{title}</strong>
							{(frequency || state) && (
								<span className="record-cadence">{[frequency, state].filter(Boolean).join(" · ")}</span>
							)}
							{items && (
								<span className="record-items">
									{items.map((value) => (
										<span key={value}>{value}</span>
									))}
								</span>
							)}
							{paragraph && <span className="record-excerpt">{paragraph}</span>}
						</button>
						<footer>
							<time dateTime={touched}>{r.updatedAt ? t("records.updated", { time: label }) : label}</time>
							{r.schedule && r.text && (
								<button type="button" onClick={() => onOpen(r)}>
									{t("records.lastResult")}
								</button>
							)}
							{r.schedule && !r.itemId && (
								<button
									type="button"
									onClick={() =>
										side.open({
											key: `schedule:${scheduleId}`,
											title: r.title,
											fillWorkspace: true,
											content: <SchedulePanel scheduleId={scheduleId} />,
										})
									}
								>
									{t("tasks.scheduleDetails")}
								</button>
							)}
							{(!r.schedule || r.itemId || r.messageId) && (
								<button type="button" onClick={() => (openOriginal ? original(r) : onOpen(r))}>
									{t(openOriginal ?? "records.open")}
									<ArrowUpRight size={14} aria-hidden />
								</button>
							)}
						</footer>
					</div>
				);
			})}
			{records.length > 1 && (
				<button type="button" className="record-expand" onClick={() => setAll(!showAll)}>
					{showAll ? t("records.collapse") : t("records.pinnedCount", { count: records.length - 1 })}
					<More size={14} aria-hidden />
				</button>
			)}
		</section>
	);
}

export function RecordFeed({
	onOpen,
	onPick,
	onAdd,
	onSelect,
	onFiles,
}: {
	onOpen: OpenRecord;
	onPick: () => void;
	onAdd: () => void;
	onSelect: () => void;
	onFiles: (files: File[]) => void;
}) {
	const { t } = useTranslation();
	const page = useRecords({ view: "home", limit: 40 });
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
		<div className="record-feed">
			{pins.length > 0 && <Pinned records={pins} onPick={onPick} onOpen={onOpen} />}
			{!page.records.length && (
				<FirstRecord onAdd={onAdd} onFiles={onFiles} onOpen={onOpen} onSelect={onSelect} onPick={onPick} />
			)}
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
			{page.records.length > 0 && (
				<div className="record-shortcuts">
					<button type="button" onClick={onSelect}>
						<History />
						{t("records.select")}
					</button>
					{!pins.length && (
						<button type="button" onClick={onPick}>
							<Pin />
							{t("records.manage")}
						</button>
					)}
				</div>
			)}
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
