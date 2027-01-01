import { Button, Disclosure } from "@yonder/ui-components";
import { useMeeting, useMeetingActions } from "@yonder/ui-data";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { recordingDuration } from "../features/meetings/index.ts";
import { itemUnavailable } from "./item-access.ts";
import { MeetingArchiveImage } from "./item-meeting-photos.tsx";
import {
	defaultMeetingReadingMode,
	MeetingNotesContent,
	MeetingReader,
	type MeetingReadingMode,
	meetingSummary,
	orderedPhotos,
} from "./item-meeting-reader.tsx";
import { LongMessageCollapse } from "./long-message-collapse.tsx";
import { useOpenMeetingDetail } from "./meeting-detail.tsx";
import { recordingNoteDate, recordingNoteDuration, recordingNoteTimeRange } from "./meeting-message-summary.ts";
import { MeetingOfflineMerge } from "./meeting-offline-merge.tsx";
import { MeetingStageLine } from "./meeting-stage-line.tsx";
import { memoryFileRoute, useOpenMemoryFile } from "./memory/memory-file-detail.tsx";
import { taskStatement } from "./task-brief.ts";

export function ItemMeetingCard({ id, title }: { id: string; title: string }) {
	const { t, i18n } = useTranslation();
	const detailsId = useId();
	const [expanded, setExpanded] = useState(false);
	const [params, setParams] = useSearchParams();
	const mode = params.get("recording");
	const reading = mode === "notes" || mode === "original" || mode === "topics";
	const query = useMeeting(id, reading);
	const { retry } = useMeetingActions();
	// Item results may contain the raw transcript. Only the verified recording supplies notes.
	const denied = itemUnavailable(query.error) || itemUnavailable(query.failureReason);
	const mismatch = query.data && query.data.id !== id;
	const meeting = !denied && !mismatch && query.isFetchedAfterMount && query.isSuccess ? query.data : undefined;
	// A paused network request or a cache-only read can stay idle indefinitely.
	const unavailable = denied || mismatch || query.isError || query.fetchStatus !== "fetching";
	const location = useLocation();
	const navigate = useNavigate();
	const openDetail = useOpenMeetingDetail();
	const openMemoryFile = useOpenMemoryFile();
	const openedHere = location.state?.recordingOpenedHere === true;
	function open(value: MeetingReadingMode | null, source?: string) {
		if (!value && openedHere) {
			navigate(-1);
			return;
		}
		setParams(
			(current) => {
				const next = new URLSearchParams(current);
				if (value) next.set("recording", value);
				else next.delete("recording");
				if (source) next.set("source", source);
				else next.delete("source");
				return next;
			},
			{ replace: Boolean(mode), state: mode ? location.state : { ...location.state, recordingOpenedHere: true } },
		);
	}
	const photos = orderedPhotos(meeting?.photos);
	// The two files the recording keeps in memory: its transcript and its write-up, both openable.
	const files = meeting?.memoryFiles ?? [];
	const topic = title.trim() || meeting?.topic?.trim() || meeting?.title.trim() || t("meetingRecorder.defaultTitle");
	function read(value: MeetingReadingMode, source?: string) {
		if (!openDetail(id, topic, { mode: value, ...(source ? { source } : {}) })) open(value, source);
	}
	const date = recordingNoteDate(meeting?.startedAt, i18n.resolvedLanguage);
	const duration = recordingNoteDuration(meeting?.durationMs);
	const details = [date, duration ? t(`meetingRecorder.card${duration.unit}`, duration) : null]
		.filter(Boolean)
		.join(" · ");
	const time = recordingNoteTimeRange(meeting?.startedAt, meeting?.endedAt, i18n.resolvedLanguage);
	const summary = meeting?.status === "completed" ? meetingSummary(meeting) : "";
	const brief = taskStatement(meeting?.brief, topic);
	const preview = brief && brief !== summary && brief !== meeting?.transcript?.trim() ? brief : null;
	const notes =
		meeting && summary && summary !== topic ? (
			<MeetingNotesContent meeting={meeting} summary={summary} onRead={read} />
		) : null;
	return (
		<div data-item-recording className="flex min-w-0 flex-col gap-[var(--spacing-3)] text-[var(--color-text-primary)]">
			{meeting ? (
				<>
					{preview ? (
						<>
							{expanded && notes ? notes : <p className="text-body [overflow-wrap:anywhere]">{preview}</p>}
							{notes ? (
								<Disclosure
									label={t(expanded ? "chat.collapseMessage" : "chat.expandMessage")}
									expanded={expanded}
									onToggle={() => setExpanded(!expanded)}
								/>
							) : null}
						</>
					) : notes ? (
						<LongMessageCollapse key={id} messageId={`meeting-${id}`} self={false} streaming={false}>
							{notes}
						</LongMessageCollapse>
					) : null}
					<button
						type="button"
						aria-label={t("meetingRecorder.openResult", { title: topic })}
						aria-describedby={details || time ? detailsId : undefined}
						onClick={() => read(defaultMeetingReadingMode(meeting))}
						className="flex min-h-[var(--control-lg)] w-full items-center gap-[var(--spacing-2)] border-y border-[var(--color-border-default)] py-[var(--spacing-3)] text-start hover:bg-[var(--color-bg-hover)]"
					>
						<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-1)]">
							<span className="font-medium">{t("tasks.recordingDetails")}</span>
							{details || time ? (
								<span
									id={detailsId}
									className="flex flex-wrap items-baseline gap-x-[var(--spacing-3)] text-caption tabular-nums text-[var(--color-text-secondary)]"
								>
									{details ? <span>{details}</span> : null}
									{time ? <span>{time}</span> : null}
								</span>
							) : null}
							{meeting.status !== "completed" ? <MeetingStageLine meeting={meeting} /> : null}
						</span>
						<ChevronRight
							aria-hidden="true"
							className="size-[var(--icon-md)] shrink-0 text-[var(--color-text-secondary)]"
						/>
					</button>
				</>
			) : (
				<div className="min-w-0">
					{unavailable ? (
						<div className="flex items-center justify-between gap-[var(--spacing-2)] text-caption">
							<span role="alert">{t("tasks.recordingUnavailable")}</span>
							<Button variant="link" size="sm" onClick={() => void query.refetch()}>
								{t("app.retry")}
							</Button>
						</div>
					) : (
						<p role="status" className="text-caption">
							{t("app.loading")}
						</p>
					)}
				</div>
			)}
			{files.length ? (
				<div className="mb-[var(--spacing-3)] flex flex-wrap items-center gap-x-[var(--spacing-3)] text-caption">
					{files.map((file) => (
						<Link
							key={file.path}
							to={memoryFileRoute(file.path)}
							className="underline-offset-2 hover:underline"
							onClick={(event) => {
								if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
								event.preventDefault();
								openMemoryFile(file.path);
							}}
						>
							{file.role === "transcript"
								? t("meetingRecorder.archiveTranscriptFile")
								: t("meetingRecorder.archiveMinutesFile")}
						</Link>
					))}
				</div>
			) : null}
			{photos.length ? (
				<div className="mb-[var(--spacing-3)] flex flex-wrap items-center gap-[var(--spacing-2)]" data-recording-photos>
					{photos.slice(0, 3).map((photo) => (
						<button
							key={photo.clientPhotoId}
							type="button"
							aria-label={t("meetingRecorder.archivePhoto", { time: recordingDuration(photo.elapsedMs) })}
							onClick={() => read("original", `photo-${photo.clientPhotoId}`)}
							className="flex size-[var(--control-lg)] shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-raised)]"
						>
							<MeetingArchiveImage meetingId={id} photo={photo} thumb lazy />
						</button>
					))}
					{photos[3] ? (
						<Button size="sm" variant="link" onClick={() => read("original", `photo-${photos[3]?.clientPhotoId}`)}>
							+{photos.length - 3}
						</Button>
					) : null}
				</div>
			) : null}
			{meeting && reading ? (
				<MeetingReader
					merge={
						<MeetingOfflineMerge
							meeting={meeting}
							onOpen={(target) => {
								if (target === id) open("original");
								else navigate(`/tasks/${encodeURIComponent(target)}?recording=original`, { replace: true });
							}}
						/>
					}
					meeting={meeting}
					title={topic}
					mode={mode}
					source={params.get("source")}
					onOpen={open}
					onRetry={async (confirmUnknown) => {
						await retry.mutateAsync({ id: meeting.id, confirmUnknown });
					}}
					retrying={retry.isPending}
				/>
			) : null}
		</div>
	);
}
