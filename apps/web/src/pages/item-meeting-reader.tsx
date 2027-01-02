import {
	formatMeetingTime,
	type MeetingLiveNote,
	type MeetingPhoto,
	type MeetingRecord,
	type MeetingTranscriptBatch,
	type MeetingTranscriptParagraph,
	meetingTranscriptParagraphs,
	parseMeetingTranscript,
} from "@yonder/protocol";
import { Button, Segmented } from "@yonder/ui-components";
import { usePerson } from "@yonder/ui-data";
import { X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AskMainBotContext } from "../app/ask-main-bot.tsx";
import { PEOPLE_ENABLED } from "../app/conversation-path.ts";
import { recordingSentenceHash } from "../app/product-links.ts";
import { useChatQuotaNavigation } from "../features/me/index.ts";
import { MeetingClip, recordingDuration } from "../features/meetings/index.ts";
import { MeetingLiveDocument } from "../features/meetings/meeting-live-document.tsx";
import { MeetingNote } from "../features/meetings/meeting-timeline.tsx";
import { type SpeakerDisplay, speakerDisplay } from "../features/meetings/speaker-display.ts";
import { copyText } from "../lib/clipboard.ts";
import { ForwardMessageDialog } from "./forward-message-dialog.tsx";
import { MeetingAudio, type MeetingAudioControls } from "./item-meeting-audio.tsx";
import { MeetingArchiveImage } from "./item-meeting-photos.tsx";
import { MeetingSpeaker } from "./item-meeting-speaker.tsx";
import { renderMeetingArchiveSvg } from "./meeting-archive-svg.tsx";
import { MeetingAudiencePeople, MeetingPersonScope, MeetingTranscriptText } from "./meeting-people.tsx";
import { MeetingStageLine } from "./meeting-stage-line.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import { MessageContent } from "./message-content.tsx";
import { MessageMenu, type MessageMenuTarget } from "./message-menu.tsx";
import { canonicalRecordingHref, parseRecordingLink } from "./recording-reference.tsx";
import { legacyPrimary, recordingSentence, recordingSentences } from "./recording-sentence.ts";
import { selectedSource } from "./reference-preview.tsx";
import { useLongPress } from "./use-long-press.ts";
import "./item-meeting-reader.css";

export function orderedPhotos(photos: MeetingRecord["photos"]): MeetingPhoto[] {
	return [...(photos ?? [])].sort((a, b) => a.elapsedMs - b.elapsedMs);
}

type Entry = { elapsedMs: number } & (
	| {
			kind: "batch";
			batch: MeetingTranscriptBatch;
			paragraphs: MeetingTranscriptParagraph[];
			paragraphIndex?: number;
	  }
	| { kind: "photo"; photo: MeetingPhoto }
	| { kind: "clip"; clip: NonNullable<MeetingRecord["clips"]>[number] }
	| { kind: "note"; note: MeetingLiveNote }
);

/** Source IDs derive from recorded segment indices, never a mutable transcript offset. */
function recordingEntries(meeting: MeetingRecord): Entry[] {
	const starts = new Map<number, number>();
	let elapsed = 0;
	for (const segment of [...meeting.segments].sort((a, b) => a.index - b.index)) {
		starts.set(segment.index, elapsed);
		elapsed += segment.durationMs;
	}
	const batches: Entry[] = meeting.batches
		.filter((batch) => batch.state === "completed" && batch.text?.trim())
		.map((batch) => ({
			kind: "batch",
			batch,
			elapsedMs: batch.startMs ?? starts.get(batch.firstSegment) ?? 0,
			paragraphs: meetingTranscriptParagraphs(parseMeetingTranscript(batch.text ?? "")),
		}));
	return [
		...(meeting.notes?.length || meeting.clips?.length
			? batches.flatMap((entry) =>
					entry.kind === "batch" && entry.paragraphs.length
						? entry.paragraphs.map((paragraph, paragraphIndex) => ({
								...entry,
								elapsedMs: paragraph.startMs ?? entry.elapsedMs,
								paragraphs: [paragraph],
								paragraphIndex,
							}))
						: [entry],
				)
			: batches),
		...(meeting.clips ?? []).map((clip) => ({ kind: "clip" as const, clip, elapsedMs: clip.elapsedMs })),
		...orderedPhotos(meeting.photos).map((photo) => ({ kind: "photo" as const, photo, elapsedMs: photo.elapsedMs })),
		...(meeting.notes ?? []).map((note) => ({
			kind: "note" as const,
			note,
			elapsedMs: Math.max(0, note.serverAtMs - meeting.startedAt),
		})),
	].sort((a, b) => a.elapsedMs - b.elapsedMs);
}

function entryId(entry: Entry) {
	if (entry.kind === "clip") return `clip-${entry.clip.id}`;
	if (entry.kind === "photo") return `photo-${entry.photo.clientPhotoId}`;
	if (entry.kind === "note") return `note-${entry.note.id}`;
	return `batch-${entry.batch.firstSegment}${entry.paragraphIndex ? `-paragraph-${entry.paragraphIndex}` : ""}`;
}

function CopyMarkdown({ text }: { text: string }) {
	const { t } = useTranslation();
	const [result, setResult] = useState<boolean | null>(null);
	useEffect(() => {
		if (result === null) return;
		const timer = setTimeout(() => setResult(null), 2500);
		return () => clearTimeout(timer);
	}, [result]);
	return (
		<Button
			variant="ghost"
			size="sm"
			className="ms-auto flex"
			aria-live="polite"
			onClick={async () => setResult(await copyText(text, { fallback: true }))}
		>
			<MessageActionIcon name={result ? "check" : "copy"} />
			{t(result === null ? "meetingRecorder.copyMarkdown" : result ? "app.copied" : "landing.copyFailed")}
		</Button>
	);
}

function TranscriptParagraph({
	paragraph: { startMs, endMs, speaker, text, sentences },
	meeting,
	position,
	display,
	onSeek,
}: {
	paragraph: MeetingTranscriptParagraph;
	meeting: MeetingRecord;
	position: number | null;
	display: SpeakerDisplay;
	onSeek?: ((ms: number) => void) | undefined;
}) {
	const { t } = useTranslation();
	const recordingId = meeting.id;
	const ask = useContext(AskMainBotContext);
	const content = useRef<HTMLParagraphElement>(null);
	const time = startMs === null ? null : formatMeetingTime(startMs);
	const [menu, setMenu] = useState<MessageMenuTarget | null>(null);
	const { handlers } = useLongPress(
		ask && startMs !== null && parseRecordingLink(canonicalRecordingHref({ recordingId, startMs }))
			? (point) => {
					const selected = selectedSource(content.current, text);
					// The same words may occur twice. Use the selected character position in the
					// paragraph (one space between transcript sentences), not a text search.
					const selection = window.getSelection();
					const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
					let anchor = startMs;
					let anchorText = sentences[0]?.text ?? text;
					if (range && !range.collapsed && content.current?.contains(range.startContainer)) {
						const prefix = document.createRange();
						prefix.setStart(content.current, 0);
						prefix.setEnd(range.startContainer, range.startOffset);
						let offset = prefix.toString().length + range.toString().length - range.toString().trimStart().length;
						for (const sentence of sentences) {
							if (offset < sentence.text.length) {
								anchor = sentence.startMs ?? startMs;
								anchorText = sentence.text;
								break;
							}
							offset -= sentence.text.length + 1;
						}
					}
					const version = anchorText.trim() ? recordingSentenceHash(anchorText) : undefined;
					const href = canonicalRecordingHref({ recordingId, startMs: anchor, ...(version ? { version } : {}) });
					const title = formatMeetingTime(anchor);
					setMenu({
						...point,
						target: null,
						items: [
							{
								id: "quote",
								label: t("chat.quoteMoment", { time: title }),
								icon: <MessageActionIcon name="quote" />,
								run: () => ask({ text: selected, href, title }, true),
							},
							{
								id: "copy",
								label: t("app.copy"),
								icon: <MessageActionIcon name="copy" />,
								run: () => void copyText(selected, { fallback: true }),
							},
							{
								id: "copy",
								key: "link",
								label: t("chat.copyLink"),
								icon: <MessageActionIcon name="copy" />,
								run: () => void copyText(href, { fallback: true }),
							},
						],
					});
				}
			: undefined,
	);
	return (
		<div
			className="recording-reader-paragraph"
			data-recording-at={startMs ?? undefined}
			data-playback-active={
				(position !== null && startMs !== null && endMs !== null && position >= startMs && position < endMs) ||
				undefined
			}
		>
			{time !== null && startMs !== null ? (
				<div className="recording-reader-paragraph-meta">
					{onSeek ? (
						<Button
							variant="ghost"
							size="sm"
							className="recording-time-chip tabular-nums"
							{...handlers}
							aria-keyshortcuts="Shift+F10"
							aria-label={t("meetingRecorder.seekToTranscript", { time })}
							onClick={() => onSeek(startMs)}
						>
							<time>{time}</time>
						</Button>
					) : (
						<time>{time}</time>
					)}
					{speaker ? <MeetingSpeaker meeting={meeting} speaker={speaker} display={display(speaker)} /> : null}
				</div>
			) : null}
			<p ref={content} {...handlers} className="select-text whitespace-pre-wrap wrap-anywhere">
				<MeetingTranscriptText text={text} />
			</p>
			{menu && <MessageMenu target={menu} onClose={() => setMenu(null)} />}
		</div>
	);
}

function TranscriptParagraphs({
	meeting,
	paragraphs,
	position,
	display,
	onSeek,
}: {
	paragraphs: MeetingTranscriptParagraph[];
	meeting: MeetingRecord;
	position: number | null;
	display: SpeakerDisplay;
	onSeek?: ((ms: number) => void) | undefined;
}) {
	return paragraphs.map((paragraph, index) => (
		<TranscriptParagraph
			// biome-ignore lint/suspicious/noArrayIndexKey: stored turns can repeat a timestamp or omit it
			key={`${paragraph.startMs}-${index}`}
			paragraph={paragraph}
			meeting={meeting}
			position={position}
			display={display}
			onSeek={onSeek}
		/>
	));
}

export type MeetingReadingMode = "notes" | "topics" | "original";

export function defaultMeetingReadingMode(meeting: MeetingRecord): MeetingReadingMode {
	return meetingSummary(meeting) ? "notes" : meeting.liveSummary ? "topics" : "original";
}

interface MeetingReadingProps {
	/** Optional timeline uses the reader’s existing player and its current track. */
	timeline?: (player: ReactNode, seekTo: ((ms: number) => void) | undefined, position: number | null) => ReactNode;
	merge?: ReactNode;
	meeting: MeetingRecord;
	mode: MeetingReadingMode;
	source: string | null;
	onRead: (mode: MeetingReadingMode, source?: string) => void;
	/** An explicit request can revisit the same citation after the user scrolls elsewhere. */
	anchorRequest?: { source?: string; startMs?: number; version?: string; search?: string } | undefined;
	onRetry?: ((confirmUnknown: boolean) => Promise<void> | void) | undefined;
	retrying?: boolean | undefined;
}

export function MeetingReader({
	merge,
	meeting,
	title,
	mode,
	source,
	onOpen,
	onRetry,
	retrying,
}: {
	meeting: MeetingRecord;
	title: string;
	mode: MeetingReadingMode;
	source: string | null;
	merge?: ReactNode;
	onOpen: (value: MeetingReadingMode | null, source?: string) => void;
	onRetry?: ((confirmUnknown: boolean) => Promise<void> | void) | undefined;
	retrying?: boolean | undefined;
}) {
	const { t } = useTranslation();
	const dialog = useRef<HTMLDialogElement>(null);
	const heading = useId();
	const [forwarding, setForwarding] = useState(false);
	useLayoutEffect(() => {
		const node = dialog.current;
		// The recipient picker is portalled to document.body, which a native modal makes inert.
		if (!node || forwarding) return;
		if (typeof node.showModal === "function") node.showModal();
		else node.setAttribute("open", "");
		return () => {
			if (typeof node.close === "function") node.close();
			else node.removeAttribute("open");
		};
	}, [forwarding]);
	return (
		<dialog
			ref={dialog}
			className="recording-reader"
			data-recording-reader
			aria-labelledby={heading}
			onCancel={(event) => {
				event.preventDefault();
				if (!event.currentTarget.querySelector(".photo-viewer")) onOpen(null);
			}}
		>
			<MeetingPersonScope onClose={() => onOpen(null)}>
				<MeetingReading
					canForwardMinutes
					onForwardingChange={setForwarding}
					merge={merge}
					meeting={meeting}
					mode={mode}
					source={source}
					onRead={onOpen}
					onRetry={onRetry}
					retrying={retrying}
					header={
						<>
							<h2 id={heading} className="min-w-0 flex-1 truncate text-h3 font-semibold">
								{title}
							</h2>
							<button
								type="button"
								aria-label={t("app.close")}
								className="flex size-[var(--control-md)] shrink-0 items-center justify-center rounded-[var(--radius-full)] hover:bg-[var(--color-bg-hover)]"
								onClick={() => onOpen(null)}
							>
								<X size={20} aria-hidden="true" />
							</button>
						</>
					}
				/>
			</MeetingPersonScope>
		</dialog>
	);
}

export function meetingSummary(meeting: MeetingRecord) {
	const text = meeting.summary?.trim() ?? "";
	return text === meeting.transcript?.trim() ? "" : text;
}

export function MeetingNotesContent({
	meeting,
	summary,
	entries,
	onRead,
}: Pick<MeetingReadingProps, "meeting" | "onRead"> & { summary: string; entries?: Entry[] }) {
	const { t } = useTranslation();
	// A chat without citations needn't parse the recording's transcript.
	let sources = entries;
	return (
		<MessageContent
			body={summary}
			sourceAction={(id) => {
				sources ??= recordingEntries(meeting);
				return sources.some((entry) => entryId(entry) === id) ? () => onRead("original", id) : undefined;
			}}
			renderCodeBlock={(lang, text) =>
				lang === "svg" ? renderMeetingArchiveSvg(text, t("meetingRecorder.archiveDiagram")) : null
			}
		/>
	);
}

type PipelineStage = {
	step: 1 | 2 | 3;
	pct: number | null;
	labelKey: "uploading" | "transcribing" | "summarizing";
	completed?: number;
	total?: number;
};

function recordingPipelineStage(meeting: MeetingRecord, hasSummary: boolean): PipelineStage | null {
	if (
		meeting.status === "failed" ||
		meeting.status === "completed" ||
		meeting.status === "unknown" ||
		meeting.failedStage ||
		meeting.batches.some((batch) => batch.state === "failed")
	) {
		return null;
	}
	const totalSegments = meeting.segments.length;
	const uploadedSegments = meeting.segments.filter((segment) => segment.uploaded).length;
	if (totalSegments > 0 && uploadedSegments < totalSegments) {
		const pct = Math.round((uploadedSegments / totalSegments) * 100);
		return { step: 1, pct, labelKey: "uploading", completed: uploadedSegments, total: totalSegments };
	}
	const totalBatches = meeting.batches.length;
	const completedBatches = meeting.batches.filter((batch) => batch.state === "completed").length;
	if (totalBatches > 0 && completedBatches < totalBatches) {
		const pct = Math.round((completedBatches / totalBatches) * 100);
		return { step: 2, pct, labelKey: "transcribing", completed: completedBatches, total: totalBatches };
	}
	if (!hasSummary && (totalSegments > 0 || totalBatches > 0)) {
		// Indeterminate progress when summarizing without a known total.
		return { step: 3, pct: null, labelKey: "summarizing" };
	}
	return null;
}

export function MeetingReading({
	merge,
	timeline,
	meeting,
	mode,
	source,
	onRead,
	header,
	people,
	anchorRequest,
	action,
	canForwardMinutes,
	onForwardingChange,
	onRetry,
	retrying = false,
}: MeetingReadingProps & {
	header?: ReactNode;
	people?: ReactNode;
	action?: ReactNode;
	canForwardMinutes?: boolean;
	onForwardingChange?: (active: boolean) => void;
}) {
	const { t } = useTranslation();
	const ownerId = usePerson()?.id;
	const [forwardingId, setForwardingId] = useState<string>();
	const forward = (id?: string) => {
		setForwardingId(id);
		onForwardingChange?.(!!id);
	};
	const body = useRef<HTMLDivElement>(null);
	const [compact, setCompact] = useState(false);
	const [position, setPosition] = useState<number | null>(null);
	const [retryError, setRetryError] = useState<string | null>(null);
	const [unknownConfirmed, setUnknownConfirmed] = useState(false);
	const audio = useRef<MeetingAudioControls>(null);
	const [seekNonce, setSeekNonce] = useState(0);
	const [seenAnchor, setSeenAnchor] = useState(anchorRequest);
	if (anchorRequest !== seenAnchor) {
		setSeenAnchor(anchorRequest);
		if (anchorRequest?.startMs !== undefined) setSeekNonce((value) => value + 1);
	}
	const soughtRequest = useRef<typeof anchorRequest>(undefined);
	const scrolledRequest = useRef<typeof anchorRequest>(undefined);
	const cloudUnavailable = meeting.audioRetained === false && meeting.mediaRetention !== "expired";
	const hasAudio = ownerId && meeting.segments.some((segment) => segment.durationMs > 0);
	const seekTo = hasAudio ? (ms: number) => audio.current?.seekTo(ms) : undefined;
	const { entries, fallback, paragraphs, display } = useMemo(() => {
		const entries = recordingEntries(meeting);
		const batches = entries.flatMap((entry) => (entry.kind === "batch" ? [entry] : []));
		const fallback = batches.length ? [] : meetingTranscriptParagraphs(parseMeetingTranscript(meeting.transcript));
		const paragraphs = batches.length ? batches.flatMap((batch) => batch.paragraphs) : fallback;

		return {
			entries,
			paragraphs,
			fallback: batches.length ? null : fallback,
			display: speakerDisplay(
				paragraphs.flatMap((p) => p.sentences),
				meeting.notes,
			),
		};
	}, [meeting]);
	const audioDuration = useMemo(
		() => meeting.segments.reduce((sum, segment) => sum + Math.max(0, segment.durationMs), 0),
		[meeting.segments],
	);
	const photos = orderedPhotos(meeting.photos);
	const summary = meetingSummary(meeting);
	const pipeline = recordingPipelineStage(meeting, Boolean(summary));
	const requestedStartMs = anchorRequest?.startMs;
	const requestedVersion = anchorRequest?.version;
	const validStartMs =
		requestedStartMs !== undefined && Number.isSafeInteger(requestedStartMs) && requestedStartMs >= 0
			? requestedStartMs
			: undefined;
	const sentence = useMemo(
		() =>
			validStartMs === undefined || !ownerId
				? undefined
				: recordingSentence(recordingSentences(meeting), validStartMs, requestedVersion),
		[meeting, validStartMs, requestedVersion, ownerId],
	);
	// A time alone cannot connect a merged sentence to the primary playback track.
	const targetEntryId = useMemo(() => {
		if (!sentence) return null;
		for (const entry of entries) {
			if (
				entry.kind === "batch" &&
				entry.paragraphs.some((paragraph) =>
					paragraph.sentences.some((s) => s.startMs === sentence.startMs && s.text === sentence.text),
				)
			)
				return entryId(entry);
		}
		return null;
	}, [entries, sentence]);
	const textOnly = sentence && !targetEntryId && !legacyPrimary(meeting, sentence);
	const startUnavailable =
		requestedStartMs !== undefined &&
		(validStartMs === undefined ||
			!sentence ||
			textOnly ||
			cloudUnavailable ||
			!hasAudio ||
			validStartMs >= audioDuration);
	const topics = meeting.liveSummary;
	// Use the actual displayed paragraph boundaries, including untimed legacy text and split batches.
	const query = timeline ? anchorRequest?.search?.trim().toLowerCase() : undefined;
	const cue = timeline && source?.startsWith("paragraph-") ? Number(source.slice("paragraph-".length)) : undefined;
	const targetParagraph = useMemo(() => {
		if (query) return paragraphs.findIndex((p) => p.text.toLowerCase().includes(query));
		if (cue === undefined) return -1;
		let closest = -1;
		let at = -1;
		for (const [index, p] of paragraphs.entries()) {
			if (p.startMs === null || p.startMs > cue || p.startMs <= at) continue;
			if (fallback && !p.sentences.every((s) => legacyPrimary(meeting, s))) continue;
			closest = index;
			at = p.startMs;
		}
		return closest;
	}, [cue, query, paragraphs, fallback, meeting]);
	const shown =
		targetParagraph >= 0 || validStartMs !== undefined || mode === "original"
			? "original"
			: mode === "topics" && topics
				? "topics"
				: defaultMeetingReadingMode(meeting);
	const available = entries.some((entry) => entryId(entry) === source);
	const anchor = anchorRequest ?? source;
	useLayoutEffect(() => {
		const id = typeof anchor === "string" ? anchor : anchor?.source;
		if (shown !== "original" || (targetParagraph < 0 && (!id || !available))) return;
		let node: HTMLElement | undefined | null;
		// The legacy deep-link dialog enters the top layer in its parent layout effect.
		const frame = requestAnimationFrame(() => {
			node =
				targetParagraph >= 0
					? body.current?.querySelectorAll<HTMLElement>(".recording-reader-paragraph")[targetParagraph]
					: body.current?.querySelector<HTMLElement>(`[data-recording-source="${CSS.escape(id ?? "")}"]`);
			if (!node) return;
			if (targetParagraph >= 0) node.dataset.recallTarget = query ? "search" : "cue";
			node.focus({ preventScroll: true });
			node.scrollIntoView({ block: "start" });
		});
		return () => {
			cancelAnimationFrame(frame);
			if (node) delete node.dataset.recallTarget;
		};
	}, [anchor, shown, available, targetParagraph, query]);
	useLayoutEffect(() => {
		if (validStartMs === undefined || startUnavailable || !hasAudio || shown !== "original") return;
		if (soughtRequest.current === anchorRequest) return;
		soughtRequest.current = anchorRequest;
		audio.current?.seekTo(validStartMs);
	}, [anchorRequest, validStartMs, startUnavailable, hasAudio, shown]);
	useLayoutEffect(() => {
		if (validStartMs === undefined || startUnavailable || !targetEntryId || shown !== "original") return;
		if (scrolledRequest.current === anchorRequest) return;
		const frame = requestAnimationFrame(() => {
			scrolledRequest.current = anchorRequest;
			const node = body.current?.querySelector<HTMLElement>(`[data-recording-source="${CSS.escape(targetEntryId)}"]`);
			node?.focus({ preventScroll: true });
			node?.scrollIntoView({ block: "start" });
		});
		return () => cancelAnimationFrame(frame);
	}, [anchorRequest, validStartMs, startUnavailable, targetEntryId, shown]);
	if (startUnavailable) {
		return (
			<>
				{header ? <header className="recording-reader-header">{header}</header> : null}
				<div className="recording-reader-body">
					{sentence && validStartMs !== undefined ? (
						<div className="recording-reader-entry">
							<time className="recording-reader-paragraph-meta">{formatMeetingTime(validStartMs)}</time>
							<p className="select-text whitespace-pre-wrap wrap-anywhere">{sentence.text}</p>
						</div>
					) : null}
					<p role="status" className="text-[var(--color-text-secondary)]">
						{t(sentence ? "meetingRecorder.archiveAudioUnavailable" : "meetingRecorder.sentenceUnavailable")}
					</p>
				</div>
			</>
		);
	}
	const player = hasAudio ? (
		<MeetingAudio
			key={`${ownerId}:${meeting.id}:${seekNonce}`}
			meeting={meeting}
			ownerId={ownerId}
			ref={audio}
			onOpenTranscript={timeline ? (ms) => onRead("original", `paragraph-${ms}`) : undefined}
			onScrub={timeline && shown === "original" ? (ms) => onRead("original", `paragraph-${ms}`) : undefined}
			onPosition={timeline || shown === "original" ? setPosition : undefined}
		/>
	) : null;
	function renderInsert(entry: Exclude<Entry, { kind: "batch" }>) {
		const atMs = entry.elapsedMs;
		if (entry.kind === "clip") {
			return (
				<MeetingClip item={{ id: entry.clip.id, meetingId: meeting.id, atMs, durationMs: entry.clip.durationMs }} />
			);
		}
		if (entry.kind === "note") {
			// Older suggestions carried write time, which can fall hours beyond the recording.
			return (
				<MeetingNote
					item={{
						id: entry.note.id,
						text: entry.note.text,
						atMs: atMs <= meeting.durationMs && entry.note.serverAtMs >= meeting.startedAt ? atMs : null,
					}}
				/>
			);
		}
		return (
			<button
				type="button"
				className="block w-full"
				aria-label={t("meetingRecorder.archivePhoto", { time: recordingDuration(atMs) })}
				onClick={() => onRead("original", entryId(entry))}
			>
				<MeetingArchiveImage meetingId={meeting.id} photo={entry.photo} lazy />
			</button>
		);
	}
	return (
		<>
			<header className="recording-reader-header" data-compact={compact || undefined}>
				{header}
				{!header && meeting.title?.trim() && (
					<h1 className="col-span-full truncate text-h2 font-semibold">{meeting.title}</h1>
				)}
				{meeting.status !== "completed" && !pipeline && (
					<div className="col-span-full flex flex-wrap items-center justify-between gap-[var(--spacing-2)]">
						<MeetingStageLine meeting={meeting} />
						{onRetry && (meeting.status === "failed" || meeting.status === "unknown") ? (
							<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
								{meeting.status === "unknown" ? (
									<label
										data-focus-frame
										className="flex items-center gap-[var(--spacing-1)] rounded-[var(--radius-xs)] p-[var(--spacing-1)] text-caption text-[var(--color-text-secondary)]"
									>
										<input
											data-focus-proxy
											type="checkbox"
											checked={unknownConfirmed}
											onChange={(event) => setUnknownConfirmed(event.target.checked)}
										/>
										<span>{t("meetingRecorder.confirmUnknown")}</span>
									</label>
								) : null}
								<Button
									variant="secondary"
									size="sm"
									disabled={retrying || (meeting.status === "unknown" && !unknownConfirmed)}
									onClick={() => {
										setRetryError(null);
										void Promise.resolve(onRetry(meeting.status === "unknown")).catch((cause) => {
											setRetryError(cause instanceof Error ? cause.message : t("meetingRecorder.processingFailed"));
										});
									}}
								>
									{t("app.retry")}
								</Button>
							</div>
						) : null}
						{retryError ? (
							<p role="alert" className="w-full text-caption text-[var(--color-danger)]">
								{retryError}
							</p>
						) : null}
					</div>
				)}
				{meeting.mediaRetention === "temporary" ? (
					<TemporaryMediaNotice meeting={meeting} />
				) : meeting.mediaRetention === "expired" ? (
					<p role="status" className="col-span-full text-caption text-[var(--color-text-secondary)]">
						{t("meetingRecorder.mediaExpired")}
					</p>
				) : null}
				{timeline ? timeline(player, seekTo, position) : player}
				{pipeline ? (
					<div className="recording-pipeline col-span-full" role="status" data-pipeline-step={pipeline.step}>
						<div className="recording-pipeline-row">
							<span className="recording-pipeline-label">
								{pipeline.pct === null
									? t(`meetingRecorder.pipeline.${pipeline.labelKey}`)
									: t(`meetingRecorder.pipeline.${pipeline.labelKey}Progress`, {
											pct: pipeline.pct,
											completed: pipeline.completed,
											total: pipeline.total,
										})}
							</span>
							<span className="recording-pipeline-steps">
								{t("meetingRecorder.pipeline.steps", {
									step2: t(
										pipeline.step >= 2
											? "meetingRecorder.pipeline.stepTranscribe"
											: "meetingRecorder.pipeline.stepTranscribePending",
									),
									step3: t(
										pipeline.step >= 3
											? "meetingRecorder.pipeline.stepSummarize"
											: "meetingRecorder.pipeline.stepSummarizePending",
									),
								})}
							</span>
						</div>
						<div className="recording-pipeline-track" aria-hidden="true">
							<div
								className={pipeline.pct === null ? "recording-pipeline-fill animate-pulse" : "recording-pipeline-fill"}
								style={{ width: pipeline.pct === null ? "100%" : `${pipeline.pct}%` }}
							/>
						</div>
					</div>
				) : null}
				<div className="col-span-full empty:hidden">
					<MeetingAudiencePeople id={meeting.id} />
				</div>
				{(!timeline || topics || summary) && (
					<div className="col-span-full flex items-center gap-[var(--spacing-2)]">
						<Segmented
							aria-label={t("meetingRecorder.name")}
							size="lg"
							options={[
								...(topics ? [{ value: "topics", label: t("meetingRecorder.archiveTopics") }] : []),
								{ value: "original", label: t("meetingRecorder.archiveOriginal") },
								...(!timeline || summary
									? [{ value: "notes", label: t("meetingRecorder.archiveNotes"), disabled: !summary }]
									: []),
							]}
							value={shown}
							onChange={(value) => {
								if (value === "topics" || value === "notes") return onRead(value);
								const ms = timeline && audio.current?.position?.();
								if (ms) onRead("original", `paragraph-${ms}`);
								else onRead("original");
							}}
							className="min-w-0 flex-1"
						/>
						{PEOPLE_ENABLED &&
						canForwardMinutes &&
						meeting.status === "completed" &&
						shown === "notes" &&
						summary &&
						ownerId ? (
							<Button size="sm" variant="ghost" onClick={() => forward(meeting.id)}>
								{t("chat.forwardMinutes")}
							</Button>
						) : null}
						{forwardingId && (
							<ForwardMessageDialog
								meetingId={forwardingId}
								minutesTitle={forwardingId === meeting.id ? meeting.title?.trim() || summary.split("\n")[0] : undefined}
								text={forwardingId === meeting.id ? summary : undefined}
								personId={ownerId}
								onClose={() => forward()}
							/>
						)}
						{action}
					</div>
				)}
			</header>
			<div
				ref={body}
				className="recording-reader-body"
				key={shown}
				onScroll={(e) => {
					const top = e.currentTarget.scrollTop;
					setCompact((current) => (current ? top > 5 : top > 60));
				}}
			>
				{merge}
				{shown === "topics" && topics ? (
					<>
						{topics.throughMs <= meeting.durationMs && (
							<p className="mb-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
								{t("meetingRecorder.summaryThrough", { time: recordingDuration(topics.throughMs) })}
							</p>
						)}
						<MeetingLiveDocument
							summary={topics}
							durationMs={Math.min(audioDuration || meeting.durationMs, meeting.durationMs)}
							onSeek={cloudUnavailable ? undefined : seekTo}
							items={entries.flatMap((entry) =>
								entry.kind === "batch"
									? []
									: [
											{
												id: entry.kind === "note" ? entry.note.id : entryId(entry),
												atMs: entry.elapsedMs,
												content: renderInsert(entry),
											},
										],
							)}
						/>
					</>
				) : shown === "notes" && summary ? (
					<div className="recording-report">
						<CopyMarkdown text={meeting.summary ?? summary} />
						<MeetingNotesContent meeting={meeting} summary={summary} entries={entries} onRead={onRead} />
					</div>
				) : (
					<>
						{fallback ? (
							fallback.length ? (
								<div className="recording-reader-entry">
									<TranscriptParagraphs
										meeting={meeting}
										position={position}
										paragraphs={fallback}
										display={display}
										onSeek={seekTo}
									/>
								</div>
							) : merge &&
								meeting.offlineMerge?.mergedId === meeting.id &&
								meeting.offlineMerge.canTranscribe ? null : (
								<p className="whitespace-pre-wrap wrap-anywhere">{t("meetingRecorder.archiveNoOriginal")}</p>
							)
						) : null}
						{entries.map((entry) => {
							const id = entryId(entry);
							const time = recordingDuration(entry.elapsedMs);
							if (entry.kind === "batch") {
								return (
									<section
										key={id}
										id={header ? id : undefined}
										data-recording-source={id}
										tabIndex={-1}
										className="recording-reader-entry"
									>
										<TranscriptParagraphs
											meeting={meeting}
											position={position}
											paragraphs={entry.paragraphs}
											display={display}
											onSeek={seekTo}
										/>
									</section>
								);
							}
							if (entry.kind === "note" && topics && source !== id) return null;
							if (entry.kind !== "photo") {
								return (
									<section
										key={id}
										id={header ? id : undefined}
										data-recording-source={id}
										tabIndex={-1}
										className="recording-reader-entry"
									>
										{renderInsert(entry)}
									</section>
								);
							}
							const index = photos.indexOf(entry.photo);
							const before = photos[index - 1];
							const after = photos[index + 1];
							return (
								<figure
									key={id}
									id={header ? id : undefined}
									data-recording-source={id}
									tabIndex={-1}
									className="recording-reader-entry"
								>
									<figcaption className="text-caption tabular-nums text-[var(--color-text-secondary)]">
										{t("meetingRecorder.archivePhoto", { time })}
									</figcaption>
									<MeetingArchiveImage
										meetingId={meeting.id}
										photo={entry.photo}
										zoomable
										original={source === id}
										lazy={source !== id}
									/>
									{photos.length > 1 ? (
										<div className="flex justify-between gap-[var(--spacing-2)]">
											<Button
												variant="link"
												size="sm"
												disabled={!before}
												onClick={() => before && onRead("original", `photo-${before.clientPhotoId}`)}
											>
												{t("meetingRecorder.archivePrevious")}
											</Button>
											<Button
												variant="link"
												size="sm"
												disabled={!after}
												onClick={() => after && onRead("original", `photo-${after.clientPhotoId}`)}
											>
												{t("meetingRecorder.archiveNext")}
											</Button>
										</div>
									) : null}
								</figure>
							);
						})}
					</>
				)}
				{people}
			</div>
		</>
	);
}

function TemporaryMediaNotice({ meeting }: { meeting: MeetingRecord }) {
	const { t, i18n } = useTranslation();
	const open = useChatQuotaNavigation();
	const until = meeting.mediaExpiresAt ? Date.parse(meeting.mediaExpiresAt) : NaN;
	return (
		<p role="status" className="col-span-full text-caption text-[var(--color-text-secondary)]">
			{Number.isFinite(until)
				? t("meetingRecorder.mediaUntil", {
						date: new Date(until).toLocaleString(i18n.resolvedLanguage, {
							month: "short",
							day: "numeric",
							hour: "2-digit",
							minute: "2-digit",
						}),
					})
				: t("meetingRecorder.mediaTemporary")}{" "}
			<button
				type="button"
				className="whitespace-nowrap text-[var(--color-accent-text)] hover:underline"
				onClick={() => open("/me/quota/storage")}
			>
				{t("chat.manageStorage")}
			</button>
		</p>
	);
}
