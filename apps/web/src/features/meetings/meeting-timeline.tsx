import { formatMeetingTime } from "@yonder/protocol";
import { Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { meetingPhotoId, PhotoThumbnail } from "../../preview/photo-rotation.tsx";
import {
	type LiveTimelineItem,
	liveRecordingRows,
	type liveTranscriptEntries,
	type RecordingRow,
} from "./live-transcript.ts";
import { MeetingClip } from "./meeting-clip.tsx";
import type { RecordingWriter } from "./recording-context.tsx";
import { type SpeakerDisplay, speakerDisplay } from "./speaker-display.ts";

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
	writer,
}: {
	writer?: RecordingWriter | undefined;
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onRemoveMedia?: RemoveMedia | undefined;
}) {
	const editable = Boolean(writer);
	const rows = useMemo(() => {
		const grouped = liveRecordingRows(transcript, items ?? [], photos);
		return editable
			? grouped.flatMap<RecordingRow>((row) => (row.kind === "speech" && row.turns ? row.turns : [row]))
			: grouped;
	}, [transcript, photos, items, editable]);
	const display = speakerDisplay(
		transcript,
		items?.filter((item) => item.kind === "note"),
	);
	const latest = rows.findLast((entry) => entry.kind === "speech");
	return rows.map((row, index) => (
		<Row
			writer={writer}
			key={rowKey(row)}
			row={row}
			previous={rows[index - 1]}
			current={row === latest}
			display={display}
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

function Row({
	previous,
	row,
	current,
	display,
	onPhotoOpen,
	onSendToBot,
	onMessageOpen,
	onRemoveMedia,
	writer,
}: {
	writer?: RecordingWriter | undefined;
	row: RecordingRow;
	previous: RecordingRow | undefined;
	current: boolean;
	display: SpeakerDisplay;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onRemoveMedia?: RemoveMedia | undefined;
}) {
	if (row.kind === "message") return <MessageRow item={row.item} onOpen={onMessageOpen} />;
	if (row.kind !== "speech")
		return (
			<MeetingMaterial row={row} onPhotoOpen={onPhotoOpen} onSendToBot={onSendToBot} onRemoveMedia={onRemoveMedia} />
		);
	const last = previous?.kind === "speech" ? previous.timing : undefined;
	const sameSpeaker = Boolean(
		last?.speaker &&
			row.timing?.speaker &&
			row.timing.speaker.batch === last.speaker.batch &&
			row.timing.speaker.number === last.speaker.number &&
			row.timing.startMs - last.endMs < 30_000,
	);
	return <SpeechRow writer={writer} entry={row} current={current} display={display} sameSpeaker={sameSpeaker} />;
}

export function MeetingMaterial({
	row,
	onPhotoOpen,
	onSendToBot,
	onRemoveMedia,
}: {
	row: Exclude<RecordingRow, { kind: "speech" | "message" }>;
	onPhotoOpen: (id: string, button: HTMLButtonElement) => void;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onRemoveMedia?: RemoveMedia | undefined;
}) {
	if (row.kind === "photo") return <PhotoRow item={row.item} onOpen={onPhotoOpen} onSendToBot={onSendToBot} />;
	if (row.kind === "clip") return <ClipRow onRemoveMedia={onRemoveMedia} item={row.item} />;
	return <MeetingNote item={row.item} />;
}

export function MeetingNote({ item }: { item: { id: string; atMs: number | null; text: string } }) {
	const { t } = useTranslation();
	const suggestion = item.id.startsWith("suggestion:");
	return (
		<aside className="meeting-transcript-entry meeting-note" data-suggestion={suggestion || undefined}>
			<div className="meeting-transcript-meta">
				<strong>{t(suggestion ? "meetingRecorder.botSuggestion" : "meetingRecorder.quickNote")}</strong>
				{item.atMs !== null && <time>{formatMeetingTime(item.atMs)}</time>}
			</div>
			<p className="whitespace-pre-wrap wrap-anywhere">{item.text}</p>
		</aside>
	);
}

function SpeechRow({
	writer,
	sameSpeaker,
	entry,
	current,
	display,
}: {
	writer?: RecordingWriter | undefined;
	entry: Extract<RecordingRow, { kind: "speech" }>;
	sameSpeaker: boolean;
	current: boolean;
	display: SpeakerDisplay;
}) {
	const { t } = useTranslation();
	const { timing, text } = entry;
	const previous = Number(timing?.speaker?.number ?? 0);
	const label = timing?.speaker && display(timing.speaker);
	const meta = timing && (
		<>
			{label === "quiet" ? (
				writer ? (
					<Pencil size={12} aria-hidden />
				) : null
			) : timing.speaker ? (
				<span>
					{t(label === "scoped" ? "meetingRecorder.scopedSpeaker" : "meetingRecorder.liveSpeaker", timing.speaker)}
				</span>
			) : null}
			<time>{formatMeetingTime(timing.startMs)}</time>
		</>
	);
	return (
		<div className="meeting-transcript-entry" data-current={current || undefined}>
			{timing && writer && timing.endMs > timing.startMs && text.length <= 900 ? (
				<label className="meeting-transcript-meta recording-speaker">
					{meta}
					<select
						aria-label={`${t("meetingRecorder.correctName")} · ${formatMeetingTime(timing.startMs)}`}
						disabled={writer.disabled}
						value={previous}
						onChange={(e) =>
							void writer.save({
								text: "",
								speakerCorrection: {
									expectedText: text,
									previous,
									speaker: Number(e.target.value),
									startMs: timing.startMs,
									endMs: timing.endMs,
								},
							})
						}
					>
						{!previous && (
							<option value={0} disabled>
								{t("meetingRecorder.correctName")}
							</option>
						)}
						{Array.from({ length: 8 }, (_, i) => i + 1).map((number) => (
							<option value={number} key={number} disabled={number === previous}>
								{t("meetingRecorder.liveSpeaker", { number })}
							</option>
						))}
					</select>
				</label>
			) : timing && !sameSpeaker ? (
				<div className="meeting-transcript-meta">{meta}</div>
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

export type RemoveMedia = (kind: "photo" | "clip", id: string) => Promise<void>;
export function RemoveButton({ onRemove, kind, id }: { onRemove: RemoveMedia; kind: "photo" | "clip"; id: string }) {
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
	const time = formatMeetingTime(item.atMs);
	return (
		<figure className="meeting-transcript-entry">
			<time>{time}</time>
			{url ? (
				<button
					type="button"
					className="meeting-transcript-photo"
					onClick={(event) => onOpen(photo.id, event.currentTarget)}
				>
					<PhotoThumbnail
						photoId={meetingPhotoId(photo.id)}
						src={url}
						alt={t("meetingRecorder.cameraPhoto", { time })}
					/>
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
			live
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
