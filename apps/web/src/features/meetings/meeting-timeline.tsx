import { formatMeetingTime } from "@yonder/protocol";
import { Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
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
import { MeetingClip } from "./meeting-clip.tsx";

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
	onRemoveMedia,
}: {
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onRemoveMedia?: RemoveMedia | undefined;
}) {
	const rows = useMemo(
		() => (items?.length ? liveRecordingRows(transcript, items) : legacyRows(transcript, photos)),
		[transcript, photos, items],
	);
	const batches = new Set(transcript.flatMap(({ timing }) => (timing?.speaker ? [timing.speaker.batch] : [])));
	const latest = rows.findLast((entry) => entry.kind === "speech");
	return rows.map((row, index) => (
		<Row
			key={rowKey(row)}
			row={row}
			previous={rows[index - 1]}
			current={row === latest}
			showBatch={batches.size > 1}
			onPhotoOpen={onPhotoOpen}
			onSendToBot={onSendToBot}
			onMessageOpen={onMessageOpen}
			onRemoveMedia={onRemoveMedia}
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
	previous,
	row,
	current,
	showBatch,
	onPhotoOpen,
	onSendToBot,
	onMessageOpen,
	onRemoveMedia,
}: {
	row: RecordingRow;
	previous: RecordingRow | undefined;
	current: boolean;
	showBatch: boolean;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onRemoveMedia?: RemoveMedia | undefined;
}) {
	if (row.kind === "photo")
		return <PhotoRow onRemoveMedia={onRemoveMedia} item={row.item} onOpen={onPhotoOpen} onSendToBot={onSendToBot} />;
	if (row.kind === "clip") return <ClipRow onRemoveMedia={onRemoveMedia} item={row.item} />;
	if (row.kind === "message") return <MessageRow item={row.item} onOpen={onMessageOpen} />;
	if (row.kind === "note") return <NoteRow item={row.item} />;
	const last = previous?.kind === "speech" ? previous.timing : undefined;
	const sameSpeaker = Boolean(
		last?.speaker &&
			row.timing?.speaker &&
			row.timing.speaker.batch === last.speaker.batch &&
			row.timing.speaker.number === last.speaker.number &&
			row.timing.startMs - last.endMs < 30_000,
	);
	return <SpeechRow entry={row} current={current} showBatch={showBatch} sameSpeaker={sameSpeaker} />;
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
	sameSpeaker,
	entry,
	current,
	showBatch,
}: {
	entry: Extract<RecordingRow, { kind: "speech" }>;
	sameSpeaker: boolean;
	current: boolean;
	showBatch: boolean;
}) {
	const { t } = useTranslation();
	return (
		<div className="meeting-transcript-entry" data-current={current || undefined}>
			{entry.timing && !sameSpeaker ? (
				<div className="meeting-transcript-meta">
					{entry.timing.speaker ? (
						<span>
							{t(showBatch ? "meetingRecorder.scopedSpeaker" : "meetingRecorder.liveSpeaker", entry.timing.speaker)}
						</span>
					) : null}
					<time>{formatMeetingTime(entry.timing.startMs)}</time>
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

type RemoveMedia = (kind: "photo" | "clip", id: string) => Promise<void>;
function RemoveButton({ onRemove, kind, id }: { onRemove: RemoveMedia; kind: "photo" | "clip"; id: string }) {
	const { t } = useTranslation();
	const [state, setState] = useState<"idle" | "confirm" | "removing" | "failed">("idle");
	const busy = state === "removing";
	return (
		<span className="meeting-remove-media">
			{state === "idle" ? (
				<button
					type="button"
					aria-label={t(kind === "photo" ? "meetingRecorder.removePhoto" : "meetingRecorder.removeClip")}
					onClick={() => setState("confirm")}
				>
					<Trash2 size={16} />
				</button>
			) : (
				<>
					<button type="button" disabled={busy} onClick={() => setState("idle")}>
						{t("app.cancel")}
					</button>
					<button
						type="button"
						className="meeting-remove-confirm"
						disabled={busy}
						onClick={() => {
							setState("removing");
							void onRemove(kind, id).then(
								() => setState("idle"),
								() => setState("failed"),
							);
						}}
					>
						{t("meetingRecorder.removeMedia")}
					</button>
					{state === "failed" ? <span role="alert">{t("meetingRecorder.removeFailed")}</span> : null}
				</>
			)}
		</span>
	);
}

function PhotoRow({
	onRemoveMedia,
	item,
	onOpen,
	onSendToBot,
}: {
	item: Extract<LiveTimelineItem, { kind: "photo" }>;
	onRemoveMedia?: RemoveMedia | undefined;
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
			<div className="flex items-center">
				<time>{time}</time>
				{onRemoveMedia ? <RemoveButton kind="photo" id={item.id} onRemove={onRemoveMedia} /> : null}
			</div>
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

function ClipRow({
	item,
	onRemoveMedia,
}: {
	onRemoveMedia?: RemoveMedia | undefined;
	item: Extract<LiveTimelineItem, { kind: "clip" }>;
}) {
	return (
		<MeetingClip
			item={item}
			action={onRemoveMedia ? <RemoveButton kind="clip" id={item.id} onRemove={onRemoveMedia} /> : null}
		/>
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
