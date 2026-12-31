import { InteractionCard } from "@yonder/chat-presentation";
import type { Message } from "@yonder/protocol";
import { Button, RecordingGlyph, TaskIcon } from "@yonder/ui-components";
import type { CachedMessage } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../app/ask-main-bot.tsx";
import { useChatQuotaNavigation } from "../features/me/index.ts";
import { recordingDuration } from "../features/meetings/index.ts";
import { ForwardMessageDialog } from "./forward-message-dialog.tsx";
import { useOpenMeetingDetail } from "./meeting-detail.tsx";
import { recordingNoteDate, recordingNoteDuration } from "./meeting-message-summary.ts";
import { MessageContent } from "./message-content.tsx";
import { documentPreview } from "./message-preview.ts";

function BlockedRecording({ meeting }: { meeting: NonNullable<Message["meeting"]> }) {
	const open = useChatQuotaNavigation();
	return <MeetingCard meeting={meeting} sync="storageFull" manage={() => open("/me/quota/storage")} />;
}
export function MeetingMessageCard(props: Omit<Parameters<typeof MeetingCard>[0], "manage">) {
	return props.sync === "storageFull" ? <BlockedRecording meeting={props.meeting} /> : <MeetingCard {...props} />;
}
function MeetingCard({
	manage,
	meeting,
	task = false,
	onOpen,
	sync,
}: {
	meeting: NonNullable<Message["meeting"]> & Pick<NonNullable<Message["taskSession"]>, "iconId">;
	/** A task session entry uses the same row with its own icon and label. */
	task?: boolean;
	self?: boolean;
	onOpen?: ((id: string) => void) | undefined;
	manage?: () => void;
	sync?: CachedMessage["recordingSync"];
}) {
	const { t, i18n } = useTranslation();
	const openMeeting = useOpenMeetingDetail();
	const detailsId = useId();
	const transcriptId = `${detailsId}-transcript`;
	const title = task ? meeting.title : meeting.title.trim() || t("meetingRecorder.defaultTitle");
	const transcript = task ? undefined : meeting.transcriptPreview?.trim();
	const status = sync
		? t(`meetingRecorder.upload.${sync}`)
		: !task && meeting.status && meeting.status !== "completed"
			? t(`meetingRecorder.processing.${meeting.status}`)
			: null;
	const date = task ? null : recordingNoteDate(meeting.startedAt, i18n.resolvedLanguage);
	const duration = task ? null : recordingNoteDuration(meeting.durationMs);
	const details = [date, duration ? t(`meetingRecorder.card${duration.unit}`, duration) : null]
		.filter(Boolean)
		.join(" · ");
	const open =
		manage ??
		(onOpen && !sync
			? () => {
					const opened = !task && openMeeting(meeting.id, title, transcript ? { mode: "original" } : undefined);
					if (!opened) onOpen(meeting.id);
				}
			: undefined);
	const hasDetails = task || details || status;
	const description = [hasDetails && detailsId, transcript && transcriptId].filter(Boolean).join(" ");
	return (
		<InteractionCard
			className="interaction-card-preview"
			as="div"
			data-meeting-task-card
			title={title}
			glyph={
				task ? (
					<TaskIcon title={title} iconId={meeting.iconId} />
				) : (
					<RecordingGlyph aria-hidden size={ICON_SIZE.lg} color="var(--color-avatar-5-fg)" />
				)
			}
			label={
				manage
					? t("chat.manageStorage")
					: open
						? t(task ? "chat.openTaskSession" : "meetingRecorder.openResult", { title })
						: title
			}
			detail={
				hasDetails ? (
					<span id={detailsId} className="tabular-nums">
						{task ? <MeetingMetadata {...meeting} /> : details}
						{status ? (
							<span role="status" className="block">
								{status}
							</span>
						) : null}
					</span>
				) : undefined
			}
			onOpen={open}
			aria-describedby={description || undefined}
			marker={open ? <ChevronRight aria-hidden size={ICON_SIZE.sm} /> : null}
		>
			{transcript ? (
				<span id={transcriptId} className="line-clamp-6 whitespace-pre-wrap wrap-anywhere text-body">
					{transcript}
				</span>
			) : null}
		</InteractionCard>
	);
}

export function MeetingMetadata({
	startedAt,
	endedAt,
	durationMs,
	photoCount,
}: {
	startedAt?: number | undefined;
	endedAt?: number | undefined;
	durationMs?: number | undefined;
	photoCount?: number | undefined;
}) {
	const { t, i18n } = useTranslation();
	const start = startedAt != null && startedAt > 0 && startedAt <= 8.64e15 ? new Date(startedAt) : null;
	const end = endedAt != null && endedAt > 0 && endedAt <= 8.64e15 ? new Date(endedAt) : null;
	const range = start ? meetingRange(start, end, i18n.resolvedLanguage) : null;
	const fields = [
		range,
		typeof durationMs === "number" && Number.isFinite(durationMs) ? recordingDuration(durationMs) : null,
		typeof photoCount === "number" && Number.isSafeInteger(photoCount) && photoCount >= 0
			? t("meetingRecorder.archivePhotoCount", { count: photoCount })
			: null,
	].filter(Boolean);
	return fields.length ? (
		<span className="block text-caption tabular-nums text-[var(--color-text-secondary)]">{fields.join(" · ")}</span>
	) : null;
}

function meetingRange(start: Date, end: Date | null, locale: string | undefined) {
	const sameDay = start.toDateString() === end?.toDateString();
	const withSeconds = sameDay && start.getHours() === end?.getHours() && start.getMinutes() === end.getMinutes();
	const time = new Intl.DateTimeFormat(locale, {
		hour: "2-digit",
		minute: "2-digit",
		...(withSeconds ? { second: "2-digit" } : {}),
	});
	const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
	const from = `${date.format(start)} ${time.format(start)}`;
	return end ? `${from} – ${sameDay ? "" : `${date.format(end)} `}${time.format(end)}` : from;
}

export function RecordingLink({ id, onOpen }: { id: string; onOpen: ((id: string) => void) | undefined }) {
	const { t } = useTranslation();
	const openRecording = useOpenMeetingDetail();
	return (
		<button
			type="button"
			aria-label={t("meetingRecorder.openResult", { title: t("meetingRecorder.quoted") })}
			className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)]"
			onClick={() => {
				if (id && !openRecording(id)) onOpen?.(id);
			}}
		>
			<RecordingGlyph size={14} aria-hidden="true" />
			{t("meetingRecorder.quoted")}
		</button>
	);
}

export function SharedMinutes({ message, personId }: { message: Message; personId: string | undefined }) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const ask = useAskMainBot();
	const [view, setView] = useState<"read" | "forward">();
	const minutes = message.sharedMinutes;
	if (!minutes || !message.body) return null;
	const { title, authorName, startedAt, endedAt } = minutes;
	const locale = i18n.resolvedLanguage;
	const source = [
		authorName,
		meetingRange(new Date(startedAt), endedAt === null ? null : new Date(endedAt), locale),
	].join(" · ");
	const label = t("chat.sharedMinutes", { title });
	const body = message.body;
	const close = () => setView(undefined);

	return (
		<>
			<InteractionCard
				as="div"
				title={label}
				label={label}
				glyph={<RecordingGlyph aria-hidden size={ICON_SIZE.lg} color="var(--color-avatar-5-fg)" />}
				onOpen={() => setView("read")}
				aria-haspopup="dialog"
				detail={
					<>
						<span className="block truncate">{source}</span>
						<span className="line-clamp-2">{documentPreview(body)}</span>
					</>
				}
			/>
			{view === "read" && (
				<Overlay
					open
					mode={mode}
					size="landscape"
					title={label}
					onClose={close}
					closeLabel={t("app.close")}
					mobileBackLabel={t("app.back")}
					footer={
						<>
							<Button onClick={() => setView("forward")}>{t("chat.forward")}</Button>
							<Button
								variant="primary"
								onClick={() => {
									close();
									ask({ title: label, text: [source, body].join("\n\n"), preserveQuote: true }, true);
								}}
							>
								{t("chat.askHistory")}
							</Button>
						</>
					}
				>
					<div className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
						<p className="text-caption text-[var(--color-text-secondary)]">{source}</p>
						<MessageContent body={body} fromPerson />
					</div>
				</Overlay>
			)}
			{view === "forward" && (
				<ForwardMessageDialog
					messageId={message.id}
					minutesTitle={title}
					text={body}
					personId={personId}
					onClose={() => setView("read")}
				/>
			)}
		</>
	);
}
