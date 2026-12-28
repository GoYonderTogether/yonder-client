import type { AddLiveMeetingNoteRequest, MeetingLiveCurrent } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { keys, useApi, useDataQueryClient } from "@yonder/ui-data";
import { ArrowUp, Pencil } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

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
	const [notice, setNotice] = useState<{ id: string; error: boolean; text: string }>();
	useEffect(() => {
		if (!notice || notice.error) return;
		const timer = setTimeout(() => setNotice(undefined), 2200);
		return () => clearTimeout(timer);
	}, [notice]);
	async function save(entry: Entry) {
		if (!id || busy || offline) return false;
		setBusy(true);
		setNotice(undefined);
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
			setNotice({
				id,
				error: false,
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
			setNotice({ id, error: true, text: t("meetingRecorder.contextError") });
			return false;
		} finally {
			setBusy(false);
		}
	}
	return {
		writer: id ? { save, disabled: busy || offline } : undefined,
		notice: notice?.id === id ? notice : undefined,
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
	useEffect(() => {
		if (open) input.current?.focus();
	}, [open]);
	async function submit() {
		if (!writer || writer.disabled || !text.trim() || saving) return;
		setSaving(true);
		if (await writer.save({ text: text.trim() })) {
			setText("");
			setOpen(false);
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
					<textarea
						ref={input}
						rows={1}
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
							if (e.key === "Escape") setOpen(false);
							if (e.key === "Enter" && !e.shiftKey) {
								e.preventDefault();
								void submit();
							}
						}}
					/>
					<button
						type="submit"
						className="meeting-recording-button"
						disabled={!text.trim() || writer.disabled}
						aria-label={t("meetingRecorder.contextSave")}
					>
						<ArrowUp size={18} />
					</button>
				</form>
			)}
			<div className="meeting-recording-actions">
				{children}
				{writer && (
					<button
						type="button"
						className="meeting-recording-button meeting-recording-tool"
						aria-pressed={open}
						aria-label={t("meetingRecorder.quickNote")}
						title={t("meetingRecorder.quickNote")}
						onClick={() => setOpen(!open)}
					>
						<Pencil size={18} aria-hidden="true" />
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
