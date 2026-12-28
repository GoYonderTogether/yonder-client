import { formatMeetingTime, type MeetingRecord, meetingTranscriptParagraphs } from "@yonder/protocol";
import { IconButton, Spinner } from "@yonder/ui-components";
import { meetingAccessLost, useMeeting, usePerson } from "@yonder/ui-data";
import { ArrowUpRight, Minus, Plus } from "lucide-react";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { defaultMeetingReadingMode, MeetingReading, type MeetingReadingMode } from "../item-meeting-reader.tsx";
import { isDateOnly } from "../memory/memory-format.ts";
import { legacyPrimary, primarySentences, recordingSentences } from "../recording-sentence.ts";
import type { OpenRecord } from "./recall-model.ts";
import { usePinch } from "./recall-timeline.tsx";
import { durationLabel } from "./record-time.ts";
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
	// Only the recording's primary track can be sought against this player.
	const sentences = meeting.batches.length
		? primarySentences(meeting)
		: recordingSentences(meeting).filter((s) => legacyPrimary(meeting, s));
	const seen = new Set<number>();
	for (const p of meetingTranscriptParagraphs(sentences)) {
		if (p.startMs === null || seen.has(p.startMs)) continue;
		seen.add(p.startMs);
		linked.push({ id: `p:${p.startMs}`, ms: p.startMs, label: p.text });
	}
	return linked.filter((m) => m.ms >= 0 && m.ms < meeting.durationMs).sort((a, b) => a.ms - b.ms);
}

type Read = (mode: MeetingReadingMode, source?: string) => void;
type Actions = { onOpen: OpenRecord; action?: ReactNode; search?: string | undefined };

export function RecallRecording({ id, onOpen, action, search }: Actions & { id: string }) {
	const { t } = useTranslation();
	const owner = usePerson()?.id;
	const { data, isError, error, isFetchedAfterMount, isFetching } = useMeeting(id, true);
	if (isFetching && !isFetchedAfterMount) return <Spinner />;
	if (!owner || !data || !isFetchedAfterMount || isError || meetingAccessLost(error))
		return <p role="status">{t("recall.missing")}</p>;
	return <RecordingDocument key={`${owner}:${id}`} meeting={data} search={search} action={action} onOpen={onOpen} />;
}

function RecordingDocument({ meeting: m, action, onOpen, search }: Actions & { meeting: MeetingRecord }) {
	const { i18n, t } = useTranslation();
	const [reading, setReading] = useState<{ mode: MeetingReadingMode; source?: string; search?: string }>(() => ({
		...(search && { search }),
		mode: m.liveSummary ? "topics" : defaultMeetingReadingMode(m),
	}));
	const read: Read = (mode, source) => setReading({ mode, ...(source ? { source } : {}) });
	const date = new Date(m.startedAt);
	const title = m.topic?.trim() || m.title?.trim() || t("meetingRecorder.name");
	return (
		<article className="recall-recording">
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
							<span>
								{date.toLocaleTimeString(i18n.language, { timeStyle: "short" })}
								{m.durationMs > 0 && ` · ${durationLabel(m.durationMs)}`}
							</span>
						</time>
						{action}
						<h1>{title}</h1>
					</div>
				}
				timeline={(player, seekTo, position) =>
					m.durationMs > 0 ? (
						<RecordingTrack
							meeting={m}
							player={player}
							seekTo={seekTo}
							position={position}
							onRead={read}
							onOpen={onOpen}
						/>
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
	position,
}: {
	meeting: MeetingRecord;
	onOpen: OpenRecord;
	onRead: Read;
	player: ReactNode;
	seekTo: ((ms: number) => void) | undefined;
	position: number | null;
}) {
	const { t } = useTranslation();
	const duration = m.durationMs;
	const { records, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useRecords({
		view: "all",
		from: new Date(m.startedAt).toISOString(),
		to: new Date(m.startedAt + duration).toISOString(),
		limit: 500,
	});
	const points = useMemo(() => markers(m, isError ? [] : records, t("recall.kind.photo")), [m, records, t, isError]);
	const [zoom, setZoom] = useState(1);
	const [chosen, setChosen] = useState<Marker>();
	const center = useRef(0.5);
	const ref = usePinch(changeZoom);
	function changeZoom(inward: boolean) {
		const scroller = ref.current;
		if (scroller?.scrollWidth) center.current = (scroller.scrollLeft + scroller.clientWidth / 2) / scroller.scrollWidth;
		setZoom((z) => Math.min(16, Math.max(1, inward ? z * 2 : z / 2)));
	}
	useLayoutEffect(() => {
		const scroller = ref.current;
		if (scroller)
			scroller.scrollLeft = zoom === 1 ? 0 : scroller.scrollWidth * center.current - scroller.clientWidth / 2;
	}, [ref, zoom]);
	function select(p: Marker) {
		if (p.record) {
			onOpen(p.record);
			return;
		}
		setChosen(p);
		seekTo?.(p.ms);
		onRead("original", p.source ?? `paragraph-${p.ms}`);
	}
	// The reader can be narrower than the window. Reserve six font widths per time label.
	const [columns, setColumns] = useState(2);
	useLayoutEffect(() => {
		const ruler = ref.current;
		if (!ruler || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			const labelWidth = Number.parseFloat(getComputedStyle(ruler).fontSize) * 6;
			setColumns(Math.max(1, Math.floor(entry.contentRect.width / labelWidth)));
		});
		observer.observe(ruler);
		return () => observer.disconnect();
	}, [ref]);
	const n = Math.max(1, Math.min(zoom * columns, Math.floor(duration / 1000)));
	const ticks = Array.from({ length: n + 1 }, (_, i) => Math.round((duration * i) / n));
	// Keep all exact events accessible while revealing more time stops on zoom.
	const slots = new Map<number, Marker>();
	for (const p of points) {
		const index = Math.floor((p.ms / duration) * zoom * 12);
		if (!slots.has(index) || p.record || p.source) slots.set(index, p);
	}
	const active = position ?? chosen?.ms;
	return (
		<>
			<section className="recall-track" aria-label={t("recall.clip")}>
				<div className="recall-track-bar">
					{player ?? <small>{t("recall.unavailableAudio")}</small>}
					<IconButton
						size="sm"
						aria-label={t("recall.zoomOut")}
						disabled={zoom === 1}
						onClick={() => changeZoom(false)}
					>
						<Minus />
					</IconButton>
					<span>{zoom}×</span>
					<IconButton size="sm" aria-label={t("recall.zoomIn")} disabled={zoom === 16} onClick={() => changeZoom(true)}>
						<Plus />
					</IconButton>
				</div>
				<div className="recall-ruler" ref={ref}>
					<div style={{ width: `${zoom * 100}%` }}>
						{ticks.map((ms, i) => (
							<button
								type="button"
								key={ms}
								className="recall-tick"
								style={{ left: `${(i / n) * 100}%` }}
								disabled={!seekTo || ms === duration}
								onClick={() => {
									setChosen({ id: `tick:${ms}`, ms, label: "" });
									seekTo?.(ms);
									onRead("original", `paragraph-${ms}`);
								}}
							>
								{formatMeetingTime(ms)}
							</button>
						))}
						{Array.from(slots.values(), (p) => (
							<button
								key={p.id}
								type="button"
								className="recall-point"
								data-source={!!p.source || !!p.record || undefined}
								style={{ left: `${(p.ms / duration) * 100}%` }}
								title={p.label}
								aria-label={`${formatMeetingTime(p.ms)} · ${p.label.slice(0, 52)}`}
								onClick={() => select(p)}
							/>
						))}
						{active !== undefined && (
							<span className="recall-playhead" style={{ left: `${Math.min(1, active / duration) * 100}%` }} />
						)}
					</div>
				</div>
			</section>
			{(points.some((p) => p.record) || hasNextPage) && (
				<div className="recall-related">
					{points.map(
						(p) =>
							p.record && (
								<button key={p.id} type="button" onClick={() => select(p)}>
									<time>{formatMeetingTime(p.ms)}</time>
									<span>{p.label}</span>
									<ArrowUpRight size={13} />
								</button>
							),
					)}
					{hasNextPage && (
						<button type="button" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
							{t("recall.load")}
						</button>
					)}
				</div>
			)}
		</>
	);
}
