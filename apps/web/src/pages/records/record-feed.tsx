import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { ConfirmDialog, TabIcon } from "@yonder/ui-shell";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Camera, MapPin, Pin, Plus } from "lucide-react";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { revealPageOnce } from "../../app/page-reveal.ts";
import { useAppNotice } from "../../features/shared/notice.tsx";
import { PersonLinkedText } from "../person-linked-text.tsx";
import { useLongPress } from "../use-long-press.ts";
import { RecordMedia } from "./recall-media.tsx";
import { type OpenRecord, sourceLabel } from "./recall-model.ts";
import { RecordInline } from "./record-inline.tsx";
import { recordPinChange } from "./record-marks.ts";
import { recordPreview, recordTitle } from "./record-preview.ts";
import { durationLabel, groupRecords, sourceTime } from "./record-time.ts";
import { type PersonalRecord, useRecordActions, type useRecords } from "./records-api.ts";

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
	botName,
	record: r,
	onOpen,
	onUnpin,
	menu,
}: {
	activeTag: string;
	botName: string;
	record: PersonalRecord;
	onOpen: OpenRecord;
	onUnpin: OpenRecord;
	menu?: EntryMenu | undefined;
}) {
	const { t, i18n } = useTranslation();
	const ask = useAskMainBot();
	const { handlers, pressed } = useLongPress(r.pinned ? () => onUnpin(r) : undefined);
	const { title, items, body } = useMemo(() => recordPreview(r, t), [r, t]);
	const tags = activeTag ? r.tags.filter((tag) => tag !== activeTag) : r.tags;
	const note = r.kind === "note";
	const recording = r.kind === "recording";
	const place =
		r.place ||
		(r.location && !body && !r.attachments.length ? `${r.location.lat.toFixed(4)}, ${r.location.lng.toFixed(4)}` : "");
	const at = (r.pinned && r.schedule && r.updatedAt) || r.at;
	const clock = sourceTime(at, i18n.language, t, "card");
	const timeLabel = [
		sourceTime(at, i18n.language, t),
		r.savedAt && r.savedAt !== at && t("records.savedAt", { time: sourceTime(r.savedAt, i18n.language, t) }),
	]
		.filter(Boolean)
		.join(" · ");
	const source = recording
		? [t("records.searchTypes.recording"), durationLabel(r.durationMs)].filter(Boolean).join(" · ")
		: r.connector || r.recordSource
			? sourceLabel(r, t, i18n.language)
			: "";
	const caption = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [overflow, setOverflow] = useState(false);
	useLayoutEffect(() => {
		const node = caption.current;
		if (!node || !body) return;
		const measure = () => {
			const style = getComputedStyle(node);
			const limit = Number.parseFloat(style.getPropertyValue("--record-lines")) * Number.parseFloat(style.lineHeight);
			setOverflow(node.scrollHeight > limit + 1);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}, [body]);
	function toggle() {
		const node = caption.current;
		const scroll = node?.closest<HTMLElement>("[data-frame-scroll]");
		if (expanded && node && scroll && node.getBoundingClientRect().top < scroll.getBoundingClientRect().top)
			node.closest("article")?.scrollIntoView({ block: "start" });
		setExpanded(!expanded);
	}
	const primary =
		body && overflow
			? t(expanded ? "records.collapse" : "recall.expand")
			: r.schedule
				? t("records.viewPlan")
				: recording
					? t("records.viewRecording")
					: !note && r.kind !== "photo"
						? t("records.viewDetail")
						: "";
	const quote = (body || items || recording || !note) && r.text?.trim();
	return (
		<article className={r.pinned ? "record-entry record-pin" : "record-entry"} data-pressed={pressed || undefined}>
			<header className="record-header">
				{r.pinned && (
					<IconButton
						size="sm"
						className="record-unpin"
						title={t(r.schedule ? "records.unpinSchedule" : "records.unpinAndKeep")}
						aria-label={t(r.schedule ? "records.unpinSchedule" : "records.unpinAndKeep")}
						onClick={() => onUnpin(r)}
					>
						<Pin />
					</IconButton>
				)}
				<button type="button" className="record-open" aria-label={title} {...handlers} onClick={() => onOpen(r)}>
					<strong className="record-name">{title}</strong>
					<time dateTime={at} title={timeLabel}>
						{clock}
					</time>
				</button>
			</header>
			{body && (
				<div ref={caption} className="record-caption" data-expanded={expanded || undefined}>
					{note ? <RecordInline text={body} /> : <PersonLinkedText text={body} />}
				</div>
			)}
			{items && (
				<ul className="record-items">
					{items.map((item) => (
						<li key={item}>{item}</li>
					))}
				</ul>
			)}
			{(r.attachments.length > 0 || r.url) && (
				<div className="record-body">
					<RecordMedia record={r} feed />
				</div>
			)}
			{(!!place || !!source || tags.length > 0) && (
				<div className="record-meta">
					{source && (
						<button type="button" onClick={() => onOpen(r)}>
							{source}
						</button>
					)}
					{tags.map((tag) => (
						<FeedTag key={tag} name={tag} />
					))}
					{place && (
						<button type="button" className="record-place" onClick={() => onOpen(r)}>
							<MapPin aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
							{place}
						</button>
					)}
				</div>
			)}
			{(primary || quote || (note && menu)) && (
				<footer className="record-actions">
					{primary && (
						<button
							type="button"
							className="record-primary"
							aria-expanded={body && overflow ? expanded : undefined}
							onClick={body && overflow ? toggle : () => onOpen(r)}
						>
							{primary}
						</button>
					)}
					{quote && (
						<button type="button" onClick={() => ask({ title, text: quote, preserveQuote: true }, true)}>
							{t("records.ask", {
								name: i18n.language.startsWith("zh") && /^[a-z0-9]/i.test(botName) ? ` ${botName}` : botName,
							})}
						</button>
					)}
					{note && menu && <div className="record-options">{menu(r)}</div>}
				</footer>
			)}
		</article>
	);
}

function Unpin({ record: r, close }: { record: PersonalRecord; close: () => void }) {
	const { t } = useTranslation();
	const { change } = useRecordActions();
	const notice = useAppNotice();
	return (
		<ConfirmDialog
			open
			title={t(r.schedule ? "records.unpinSchedule" : "records.unpinAndKeep")}
			body={recordTitle(r, t)}
			confirmLabel={t("records.unpin")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			backLabel={t("app.back")}
			busy={change.isPending}
			error={change.isError ? t("records.failed") : null}
			onCancel={close}
			onConfirm={() =>
				change.mutate(recordPinChange(r, false), {
					onSuccess: () => {
						close();
						notice({
							tone: "success",
							key: r.id,
							text: t(r.schedule ? "records.unpinned" : "records.unpinnedAndKept"),
						});
					},
				})
			}
		/>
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
	botName,
	pinsInSidebar = false,
	menu,
	page,
	onOpen,
	onAdd,
}: {
	activeTag?: string;
	botName: string;
	pinsInSidebar?: boolean;
	menu?: EntryMenu;
	page: ReturnType<typeof useRecords>;
	onOpen: OpenRecord;
	onAdd: AddRecord;
}) {
	const { t } = useTranslation();
	const { pins, entries } = groupRecords(page.records);
	const [unpin, setUnpin] = useState<PersonalRecord>();
	const entry = (record: PersonalRecord) => (
		<Entry
			activeTag={activeTag}
			botName={botName}
			menu={menu}
			key={record.id}
			record={record}
			onOpen={onOpen}
			onUnpin={setUnpin}
		/>
	);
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
			{pins.length > 0 && (!pinsInSidebar || !entries.length) && (
				<section className="record-pins" aria-label={t("records.pinned")}>
					{pins.map(entry)}
				</section>
			)}
			{!page.records.length && <FirstEntry onAdd={onAdd} />}
			{entries.map(entry)}
			{unpin && <Unpin record={unpin} close={() => setUnpin(undefined)} />}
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
