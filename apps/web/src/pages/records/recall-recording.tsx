import { formatMeetingTime, type MeetingRecord, meetingTranscriptParagraphs } from "@yonder/protocol";
import { IconButton, Spinner } from "@yonder/ui-components";
import { meetingAccessLost, useMeeting, usePerson } from "@yonder/ui-data";
import { ArrowUpRight, Minus, Plus } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { MeetingAudio, type MeetingAudioControls } from "../item-meeting-audio.tsx";
import { useOpenMeetingDetail } from "../meeting-detail.tsx";
import { isDateOnly } from "../memory/memory-format.ts";
import { legacyPrimary, primarySentences, recordingSentences } from "../recording-sentence.ts";
import type { OpenRecord } from "./recall-model.ts";
import { usePinch } from "./recall-timeline.tsx";
import { type PersonalRecord, useRecords } from "./records-api.ts";
import "./recall-recording.css";

type Marker = { id: string; ms: number; label: string; record?: PersonalRecord; source?: boolean };

export function markers(meeting: MeetingRecord, rows: PersonalRecord[], photo: string) {
	const start = meeting.startedAt;
	const duration = meeting.durationMs;
	const linked: Marker[] = rows.flatMap((r) =>
		r.meetingId === meeting.id || isDateOnly(r.at)
			? []
			: [{ id: r.id, ms: Date.parse(r.at) - start, label: r.title, record: r }],
	);
	for (const p of meeting.photos ?? [])
		linked.push({ id: p.clientPhotoId, ms: p.elapsedMs, label: photo, source: true });
	for (const n of meeting.notes ?? []) linked.push({ id: n.id, ms: n.serverAtMs - start, label: n.text, source: true });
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
	return linked.filter((m) => m.ms >= 0 && m.ms < duration).sort((a, b) => a.ms - b.ms);
}

export function RecallRecording({ id, onOpen }: { id: string; onOpen: OpenRecord }) {
	const { t } = useTranslation();
	const owner = usePerson()?.id;
	const { data, isError, error, isFetchedAfterMount, isFetching } = useMeeting(id, true);
	if (isFetching && !isFetchedAfterMount) return <Spinner />;
	if (!owner || !data || !isFetchedAfterMount || isError || meetingAccessLost(error))
		return <p role="status">{t("recall.missing")}</p>;
	if (data.durationMs <= 0) return null;
	return <RecordingTrack meeting={data} owner={owner} onOpen={onOpen} />;
}

function RecordingTrack({ meeting: m, owner, onOpen }: { meeting: MeetingRecord; owner: string; onOpen: OpenRecord }) {
	const { t } = useTranslation();
	const duration = m.durationMs;
	const { records, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useRecords({
		view: "all",
		from: new Date(m.startedAt).toISOString(),
		to: new Date(m.startedAt + duration).toISOString(),
		limit: 500,
	});
	const points = useMemo(() => markers(m, isError ? [] : records, t("recall.kind.photo")), [m, records, t, isError]);
	const audio = useRef<MeetingAudioControls>(null);
	const open = useOpenMeetingDetail();
	const navigate = useNavigate();
	const [zoom, setZoom] = useState(1);
	const [chosen, setChosen] = useState<Marker>();
	const [count, setCount] = useState(3);
	const available = m.audioRetained !== false && m.segments.some((s) => s.durationMs > 0);
	const position = useRef(0.5);
	const ref = usePinch(changeZoom);
	function changeZoom(inward: boolean) {
		const scroller = ref.current;
		if (scroller) position.current = (scroller.scrollLeft + scroller.clientWidth / 2) / scroller.scrollWidth;
		setZoom((z) => Math.min(16, Math.max(1, inward ? z * 2 : z / 2)));
	}
	useLayoutEffect(() => {
		const scroller = ref.current;
		if (scroller)
			scroller.scrollLeft = zoom === 1 ? 0 : scroller.scrollWidth * position.current - scroller.clientWidth / 2;
	}, [ref, zoom]);
	function select(p: Marker) {
		setChosen(p);
		if (p.record) {
			onOpen(p.record);
			return;
		}
		if (available && !p.source) {
			audio.current?.seekTo(p.ms);
			return;
		}
		if (!open(m.id, m.title, { mode: "original", startMs: p.ms })) navigate(`/tasks/${encodeURIComponent(m.id)}`);
	}
	const n = Math.max(1, Math.min(zoom * 4, Math.floor(duration / 1000)));
	const ticks = Array.from({ length: n + 1 }, (_, i) => Math.round((duration * i) / n));
	// Closely spaced markers share a stop on the overview. Zooming reveals neighbours.
	const slots = new Map<number, Marker>();
	for (const p of points) {
		const index = Math.floor((p.ms / duration) * zoom * 12);
		if (!slots.has(index) || p.record || p.source) slots.set(index, p);
	}
	const focus = chosen && !chosen.record ? points.find((p) => p.id === chosen.id) : undefined;
	const list = focus ? [focus, ...points.filter((p) => p !== focus)] : points;
	return (
		<section className="recall-track" aria-label={t("recall.clip")}>
			<div className="recall-heading">
				<strong>{t("recall.clip")}</strong>
				<IconButton aria-label={t("recall.zoomOut")} disabled={zoom === 1} onClick={() => changeZoom(false)}>
					<Minus />
				</IconButton>
				<span>{zoom}×</span>
				<IconButton aria-label={t("recall.zoomIn")} disabled={zoom === 16} onClick={() => changeZoom(true)}>
					<Plus />
				</IconButton>
			</div>
			{available ? (
				<MeetingAudio meeting={m} ownerId={owner} ref={audio} />
			) : (
				<small>{t("recall.unavailableAudio")}</small>
			)}
			<div className="recall-ruler" ref={ref}>
				<div style={{ width: `${zoom * 100}%` }}>
					{ticks.map((ms, i) => (
						<button
							key={ms}
							type="button"
							className="recall-tick"
							style={{ left: `${(i / n) * 100}%` }}
							disabled={!available || ms === duration}
							onClick={() => audio.current?.seekTo(ms)}
						>
							{formatMeetingTime(ms)}
						</button>
					))}
					{Array.from(slots.values(), (p) => (
						<button
							key={p.id}
							type="button"
							className="recall-point"
							data-source={p.source || !!p.record || undefined}
							style={{ left: `${(p.ms / duration) * 100}%` }}
							title={p.label}
							aria-label={`${formatMeetingTime(p.ms)} · ${p.label.slice(0, 52)}`}
							onClick={() => select(p)}
						/>
					))}
				</div>
			</div>
			{list.slice(0, count).map((p) => (
				<button
					key={p.id}
					type="button"
					className="recall-clip"
					aria-current={p.id === chosen?.id}
					onClick={() => select(p)}
				>
					<time>{formatMeetingTime(p.ms)}</time>
					<span>{p.label}</span>
					{(p.record || p.source || !available) && <ArrowUpRight size={14} />}
				</button>
			))}
			{list.length > 3 && (
				<button type="button" className="recall-action" onClick={() => setCount(count === 3 ? list.length : 3)}>
					{t(count === 3 ? "recall.showAll" : "recall.collapse")}
				</button>
			)}
			{hasNextPage && (
				<button
					type="button"
					className="recall-action"
					disabled={isFetchingNextPage}
					onClick={() => void fetchNextPage()}
				>
					{t("recall.load")}
				</button>
			)}
		</section>
	);
}
