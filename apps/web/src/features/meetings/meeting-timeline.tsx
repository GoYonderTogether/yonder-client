import { formatMeetingTime } from "@yonder/protocol";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
	type LiveTimelineItem,
	liveRecordingRows,
	liveRecordingTimeline,
	type liveTranscriptEntries,
	type RecordingRow,
} from "../../app/live-transcript.ts";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { useObjectUrl } from "../../lib/use-object-url.ts";

/**
 * The recording timeline. In the single-source case it is the plain transcript-plus-photos list it
 * has always been; when photos, clips and chat lines from several sources are present, everything
 * is ordered by server time (DESIGN 3.2). Chat lines are drawn in the chat's own bubble shape,
 * smaller, and open the message in the conversation.
 */
export function MeetingTimeline({
	transcript,
	photos,
	items,
	onPhotoOpen,
	onSendToBot,
	onMessageOpen,
}: {
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
}) {
	const rows = useMemo(
		() => (items?.length ? liveRecordingRows(transcript, items) : legacyRows(transcript, photos)),
		[transcript, photos, items],
	);
	const batches = new Set(transcript.flatMap(({ timing }) => (timing?.speaker ? [timing.speaker.batch] : [])));
	const latest = rows.findLast((entry) => entry.kind === "speech");
	return rows.map((row) => (
		<Row
			key={rowKey(row)}
			row={row}
			current={row === latest}
			showBatch={batches.size > 1}
			onPhotoOpen={onPhotoOpen}
			onSendToBot={onSendToBot}
			onMessageOpen={onMessageOpen}
		/>
	));
}

function rowKey(row: RecordingRow) {
	if (row.kind === "speech") return `speech:${row.index}`;
	// Late speech can move a photo without changing it. Keep the existing image and focus mounted.
	return `${row.kind}:${row.item.id}`;
}

function legacyRows(transcript: ReturnType<typeof liveTranscriptEntries>, photos: MeetingPhoto[]): RecordingRow[] {
	return liveRecordingTimeline(transcript, photos).map((entry) =>
		entry.kind === "photo"
			? { kind: "photo", item: { kind: "photo", id: entry.photo.id, atMs: entry.photo.elapsedMs, photo: entry.photo } }
			: entry,
	);
}

function Row({
	row,
	current,
	showBatch,
	onPhotoOpen,
	onSendToBot,
	onMessageOpen,
}: {
	row: RecordingRow;
	current: boolean;
	showBatch: boolean;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
}) {
	if (row.kind === "photo") return <PhotoRow item={row.item} onOpen={onPhotoOpen} onSendToBot={onSendToBot} />;
	if (row.kind === "clip") return <ClipRow item={row.item} />;
	if (row.kind === "message") return <MessageRow item={row.item} onOpen={onMessageOpen} />;
	if (row.kind === "note") return <NoteRow item={row.item} />;
	return <SpeechRow entry={row} current={current} showBatch={showBatch} />;
}

function NoteRow({ item }: { item: Extract<LiveTimelineItem, { kind: "note" }> }) {
	const { t } = useTranslation();
	return (
		<div className="meeting-transcript-entry">
			<div className="meeting-transcript-meta">
				<time>[{formatMeetingTime(item.atMs)}]</time>
				<strong>{t("meetingRecorder.quickNote")}</strong>
			</div>
			<p className="whitespace-pre-wrap wrap-anywhere">{item.text}</p>
		</div>
	);
}

function SpeechRow({
	entry,
	current,
	showBatch,
}: {
	entry: Extract<RecordingRow, { kind: "speech" }>;
	current: boolean;
	showBatch: boolean;
}) {
	const { t } = useTranslation();
	return (
		<div className="meeting-transcript-entry" data-current={current || undefined}>
			{entry.timing ? (
				<div className="meeting-transcript-meta">
					<time>[{formatMeetingTime(entry.timing.startMs)}]</time>
					{entry.timing.speaker ? (
						<span>
							{t(showBatch ? "meetingRecorder.scopedSpeaker" : "meetingRecorder.liveSpeaker", entry.timing.speaker)}
						</span>
					) : null}
				</div>
			) : null}
			<p>
				{(entry.turns ?? [entry]).map((turn, index) => (
					<span key={turn.index} data-transcript-start-ms={turn.timing?.startMs}>
						{index ? " " : ""}
						{turn.text}
					</span>
				))}
			</p>
		</div>
	);
}

function PhotoRow({
	item,
	onOpen,
	onSendToBot,
}: {
	item: Extract<LiveTimelineItem, { kind: "photo" }>;
	onOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const url = useObjectUrl(item.photo?.image);
	const photo = item.photo;
	if (!photo) return null;
	const time = `[${formatMeetingTime(item.atMs)}]`;
	return (
		<figure className="meeting-transcript-entry">
			<time>{time}</time>
			{url ? (
				<button
					type="button"
					className="meeting-transcript-photo"
					onClick={(event) => onOpen(photo.id, event.currentTarget)}
				>
					<img src={url} alt={t("meetingRecorder.cameraPhoto", { time })} />
				</button>
			) : null}
			{/* A photo is not sent to the Bot by taking it; only this explicit action spends image understanding. */}
			{onSendToBot ? (
				<button
					type="button"
					className="meeting-transcript-send"
					disabled={item.sentToBot}
					onClick={() => onSendToBot(photo.id)}
				>
					{t(item.sentToBot ? "meetingRecorder.sentToBot" : "meetingRecorder.sendToBot")}
				</button>
			) : null}
		</figure>
	);
}

function ClipRow({ item }: { item: Extract<LiveTimelineItem, { kind: "clip" }> }) {
	const { t } = useTranslation();
	return (
		<figure className="meeting-transcript-entry">
			<time>[{formatMeetingTime(item.atMs)}]</time>
			<span className="meeting-transcript-clip">
				<span className="meeting-transcript-clip-cover" aria-hidden="true" />
				{t("meetingRecorder.videoClip", {
					duration: t("meetingRecorder.cardSeconds", { seconds: Math.round(item.durationMs / 1000) }),
				})}
			</span>
		</figure>
	);
}

function MessageRow({
	item,
	onOpen,
}: {
	item: Extract<LiveTimelineItem, { kind: "message" }>;
	onOpen?: ((messageId: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const self = item.sender === "owner";
	const body = (
		<>
			<span className="meeting-transcript-message-text">{item.text}</span>
		</>
	);
	return (
		<div className="meeting-transcript-entry meeting-transcript-message-row" data-self={self || undefined}>
			<time>[{formatMeetingTime(item.atMs)}]</time>
			{onOpen ? (
				<button
					type="button"
					className="meeting-transcript-message"
					aria-label={t("meetingRecorder.jumpToChat")}
					onClick={() => onOpen(item.messageId)}
				>
					{body}
				</button>
			) : (
				<span className="meeting-transcript-message">{body}</span>
			)}
		</div>
	);
}
