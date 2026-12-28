import { formatMeetingTime, type MeetingRecord } from "@yonder/protocol";
import { Spinner } from "@yonder/ui-components";
import { meetingAccessLost, useMeeting, usePerson } from "@yonder/ui-data";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { defaultMeetingReadingMode, MeetingReading, type MeetingReadingMode } from "../item-meeting-reader.tsx";
import { recordingNoteTimeRange } from "../meeting-message-summary.ts";
import { isDateOnly, memoryFormat } from "../memory/memory-format.ts";
import type { OpenRecord } from "./recall-model.ts";
import { type PersonalRecord, useRecords } from "./records-api.ts";
import "./recall-recording.css";

type Marker = { id: string; ms: number; label: string; record?: PersonalRecord; source?: string };

export function markers(meeting: MeetingRecord, rows: PersonalRecord[], photo: string) {
	const start = meeting.startedAt;
	const linked: Marker[] = rows.flatMap((r) =>
		r.meetingId === meeting.id || r.sourceMeetingId === meeting.id || isDateOnly(r.at)
			? []
			: [{ id: r.id, ms: Date.parse(r.at) - start, label: r.title, record: r }],
	);
	for (const p of meeting.photos ?? [])
		linked.push({ id: p.clientPhotoId, ms: p.elapsedMs, label: photo, source: `photo-${p.clientPhotoId}` });
	for (const n of meeting.notes ?? [])
		linked.push({ id: n.id, ms: n.serverAtMs - start, label: n.text, source: `note-${n.id}` });
	return linked.filter((m) => m.ms >= 0 && m.ms < meeting.durationMs).sort((a, b) => a.ms - b.ms);
}

type Read = (mode: MeetingReadingMode, source?: string) => void;
type Actions = { onOpen: OpenRecord; search?: string | undefined };

export function RecallRecording({ id, onOpen, search }: Actions & { id: string }) {
	const { t } = useTranslation();
	const owner = usePerson()?.id;
	const { data, isError, error, isFetchedAfterMount, isFetching } = useMeeting(id, true);
	if (isFetching && !isFetchedAfterMount) return <Spinner />;
	if (!owner || !data || !isFetchedAfterMount || isError || meetingAccessLost(error))
		return <p role="status">{t("recall.missing")}</p>;
	return <RecordingDocument key={`${owner}:${id}`} meeting={data} search={search} onOpen={onOpen} />;
}

function RecordingDocument({ meeting: m, onOpen, search }: Actions & { meeting: MeetingRecord }) {
	const { i18n, t } = useTranslation();
	const [reading, setReading] = useState<{ mode: MeetingReadingMode; source?: string; search?: string }>(() => ({
		...(search && { search }),
		mode: m.liveSummary ? "topics" : defaultMeetingReadingMode(m),
	}));
	const article = useRef<HTMLElement>(null);
	const hasTrack = m.durationMs > 0;
	useLayoutEffect(() => {
		const doc = article.current;
		const frame = doc?.closest<HTMLElement>("[data-frame-scroll]");
		if (!doc || !frame) return;
		const track = hasTrack ? doc.querySelector<HTMLElement>(".recall-track") : null;
		const measure = () => doc.style.setProperty("--track-height", `${track?.offsetHeight ?? 0}px`);
		measure();
		const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
		if (track) observer?.observe(track);

		// Accumulate slow scrolls from the last turning point, ignoring jitter and elastic overscroll.
		let edge = frame.scrollTop;
		const scroll = () => {
			const y = Math.max(0, Math.min(frame.scrollTop, frame.scrollHeight - frame.clientHeight));
			const up = doc.hasAttribute("data-scroll-up");
			edge = up ? Math.min(edge, y) : Math.max(edge, y);
			if (y === 0 || Math.abs(edge - y) >= 12) {
				doc.toggleAttribute("data-scroll-up", y > 0 && y < edge);
				edge = y;
			}
		};
		frame.addEventListener("scroll", scroll);
		return () => {
			frame.removeEventListener("scroll", scroll);
			observer?.disconnect();
		};
	}, [hasTrack]);
	const read: Read = (mode, source) => {
		const frame = article.current?.closest<HTMLElement>("[data-frame-scroll]");
		if (frame && !source && mode !== reading.mode) frame.scrollTop = 0;
		setReading({ mode, ...(source ? { source } : {}) });
	};
	const date = new Date(m.startedAt);
	// The wall-clock interval can include pauses. Playback uses the retained audio duration.
	const interval =
		recordingNoteTimeRange(m.startedAt, m.endedAt, i18n.language) ?? memoryFormat.time(date, i18n.language);
	const title = m.topic?.trim() || m.title?.trim() || t("meetingRecorder.name");
	return (
		<article className="recall-recording" ref={article}>
			<MeetingReading
				meeting={m}
				mode={reading.mode}
				source={reading.source ?? null}
				anchorRequest={reading}
				onRead={read}
				header={
					<div className="recall-recording-heading">
						<time dateTime={date.toISOString()}>
							<span>{date.toLocaleDateString(i18n.language, { dateStyle: "medium" })}</span>
							<span>{interval}</span>
						</time>
						<h1>{title}</h1>
					</div>
				}
				timeline={(player, seekTo) =>
					hasTrack ? (
						<RecordingTrack meeting={m} player={player} seekTo={seekTo} onRead={read} onOpen={onOpen} />
					) : (
						player
					)
				}
			/>
		</article>
	);
}

function RecordingTrack({
	meeting: m,
	onOpen,
	onRead,
	player,
	seekTo,
}: {
	meeting: MeetingRecord;
	onOpen: OpenRecord;
	onRead: Read;
	player: ReactNode;
	seekTo: ((ms: number) => void) | undefined;
}) {
	const { t } = useTranslation();
	const { records, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useRecords({
		view: "all",
		from: new Date(m.startedAt).toISOString(),
		to: new Date(m.startedAt + m.durationMs).toISOString(),
		limit: 500,
	});
	const points = useMemo(() => markers(m, isError ? [] : records, t("recall.kind.photo")), [m, records, t, isError]);
	const [showAll, setShowAll] = useState(false);
	const visible = showAll ? points : points.slice(0, 5);
	function select(p: Marker) {
		if (p.record) return onOpen(p.record);
		seekTo?.(p.ms);
		onRead("original", p.source);
	}
	return (
		<>
			<section className="recall-track" aria-label={t("recall.clip")}>
				{player ?? <small>{t("recall.unavailableAudio")}</small>}
			</section>
			{(points.length > 0 || hasNextPage) && (
				<details
					className="recall-related"
					onToggle={(event) => {
						if (!event.currentTarget.open) setShowAll(false);
					}}
				>
					<summary>
						{t("recall.related")}{" "}
						<span>
							{points.length}
							{hasNextPage && "+"}
						</span>
						<ChevronDown aria-hidden="true" />
					</summary>
					{visible.map((p) => (
						<button key={p.source ?? p.id} type="button" onClick={() => select(p)}>
							<time>{formatMeetingTime(p.ms)}</time>
							<span className="line-clamp-2">{p.label}</span>
							{p.record && <ArrowUpRight aria-hidden="true" />}
						</button>
					))}
					{visible.length < points.length ? (
						<button type="button" onClick={() => setShowAll(true)}>
							{t("recall.showAll")}
						</button>
					) : (
						hasNextPage && (
							<button type="button" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
								{t("recall.load")}
							</button>
						)
					)}
				</details>
			)}
		</>
	);
}
