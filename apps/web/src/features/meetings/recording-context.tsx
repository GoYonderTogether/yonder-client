import type { AddLiveMeetingNoteRequest, MeetingLiveCurrent } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { keys, useApi, useDataQueryClient } from "@yonder/ui-data";
import { ChevronDown, Pencil } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScopedNotice } from "../shared/notice.tsx";

type Entry = Omit<AddLiveMeetingNoteRequest, "clientNoteId">;
export type RecordingWriter = { disabled: boolean; save: (entry: Entry) => Promise<boolean> };

export function useRecordingWriter(
	id: string | undefined,
	join: (() => Promise<unknown>) | undefined,
	offline: boolean,
) {
	const { t } = useTranslation();
	const api = useApi();
	const client = useDataQueryClient();
	const pending = useRef(new Map<string, AddLiveMeetingNoteRequest>());
	const [busy, setBusy] = useState(false);
	const feedback = useScopedNotice(`recording:${id}`);
	const [failure, setFailure] = useState<{ id: string; kind: string }>();
	async function save(entry: Entry) {
		if (!id || busy || offline) return false;
		setBusy(true);
		const kind = entry.speakerCorrection ? "speaker" : entry.cloudSpeakers ? "cloud" : "note";
		feedback.dismiss(kind);
		setFailure((previous) => (previous?.id === id && previous.kind === kind ? undefined : previous));
		const key = JSON.stringify([id, entry]);
		const request = pending.current.get(key) ?? { ...entry, clientNoteId: crypto.randomUUID() };
		try {
			if (join && !(await join())) throw new Error("source_unavailable");
			const note = await api.addLiveMeetingNote(id, request);
			client.setQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (scene) =>
				scene?.meetingId === id && !scene.notes?.some((n) => n.id === note.id)
					? { ...scene, notes: [...(scene.notes ?? []), note] }
					: scene,
			);
			pending.current.delete(key);
			feedback.show({
				tone: "success",
				key: kind,
				text: t(
					entry.speakerCorrection
						? "meetingRecorder.speakerSaved"
						: entry.cloudSpeakers
							? "meetingRecorder.cloudSaved"
							: "meetingRecorder.noteSaved",
				),
			});
			return true;
		} catch {
			pending.current.set(key, request);
			setFailure({ id, kind });
			return false;
		} finally {
			setBusy(false);
		}
	}
	return {
		writer: id ? { save, disabled: busy || offline } : undefined,
		notice: failure && failure.id === id ? { id, error: true, text: t("meetingRecorder.contextError") } : undefined,
	};
}

export function RecordingTools({
	writer,
	children,
	end,
}: {
	writer: RecordingWriter | undefined;
	children: ReactNode;
	end: ReactNode;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [text, setText] = useState("");
	const input = useRef<HTMLTextAreaElement>(null);
	const [saving, setSaving] = useState(false);
	const pencil = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		if (!open || !input.current) return;
		input.current.focus({ preventScroll: true });
		input.current.style.height = `${input.current.scrollHeight}px`;
	}, [open]);
	function fold() {
		setOpen(false);
		pencil.current?.focus({ preventScroll: true });
	}
	async function submit() {
		if (!writer || writer.disabled || !text.trim() || saving) return;
		setSaving(true);
		if (await writer.save({ text: text.trim() })) {
			setText("");
			fold();
		}
		setSaving(false);
	}
	return (
		<>
			{writer && open && (
				<form
					className="recording-note"
					onSubmit={(e) => {
						e.preventDefault();
						void submit();
					}}
				>
					<div>
						<button
							type="button"
							className="meeting-recording-button"
							onClick={fold}
							aria-label={t("meetingRecorder.contextFold")}
						>
							<ChevronDown size={16} aria-hidden="true" />
							{t("meetingRecorder.quickNote")}
						</button>
						<button
							type="submit"
							className="meeting-recording-button"
							disabled={!text.trim() || writer.disabled || saving}
							aria-label={t("meetingRecorder.contextSave")}
						>
							{t("app.save")}
						</button>
					</div>
					<textarea
						ref={input}
						rows={2}
						maxLength={960}
						readOnly={saving}
						placeholder={t("meetingRecorder.contextHint")}
						aria-label={t("meetingRecorder.quickNote")}
						value={text}
						onChange={(e) => {
							setText(e.target.value);
							e.target.style.height = "auto";
							e.target.style.height = `${e.target.scrollHeight}px`;
						}}
						onKeyDown={(e) => {
							if (e.nativeEvent.isComposing) return;
							if (e.key === "Escape") {
								e.stopPropagation();
								fold();
							}
							if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
								e.preventDefault();
								void submit();
							}
						}}
					/>
				</form>
			)}
			<div className="meeting-recording-actions">
				{children}
				{writer && (
					<button
						type="button"
						className="meeting-recording-button meeting-recording-tool"
						ref={pencil}
						aria-pressed={open}
						aria-expanded={open}
						aria-label={t("meetingRecorder.quickNote")}
						title={t("meetingRecorder.quickNote")}
						onClick={() => setOpen(!open)}
					>
						<Pencil size={20} aria-hidden="true" />
					</button>
				)}
				{end}
			</div>
		</>
	);
}

export function CloudSpeakers({ writer }: { writer: RecordingWriter }) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [confirmed, setConfirmed] = useState(false);
	if (confirmed) return null;
	return (
		<div className="recording-speakers">
			{open ? (
				<>
					<p>{t("meetingRecorder.cloudSpeakersInfo")}</p>
					<Button variant="link" size="sm" onClick={() => setOpen(false)}>
						{t("app.cancel")}
					</Button>
					<Button
						size="sm"
						disabled={writer.disabled}
						onClick={async () => {
							if (await writer.save({ text: "", cloudSpeakers: true })) setConfirmed(true);
						}}
					>
						{t("meetingRecorder.cloudSpeakersConfirm")}
					</Button>
				</>
			) : (
				<Button variant="link" size="sm" onClick={() => setOpen(true)}>
					{t("meetingRecorder.cloudSpeakers")}
				</Button>
			)}
		</div>
	);
}
