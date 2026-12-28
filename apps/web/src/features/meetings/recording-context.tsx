import type { AddLiveMeetingNoteRequest, MeetingLiveCurrent } from "@yonder/protocol";
import { formatMeetingTime } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { keys, useApi, useDataQueryClient } from "@yonder/ui-data";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { liveTranscriptEntries } from "./live-transcript.ts";

export function RecordingContext({
	id,
	join,
	disabled,
	saved,
	transcript,
}: {
	id: string;
	join: (() => Promise<unknown>) | undefined;
	disabled: boolean;
	saved: () => void;
	transcript: ReturnType<typeof liveTranscriptEntries>;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [kind, setKind] = useState("note");
	const [text, setText] = useState("");
	const [line, setLine] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const pending = useRef<{ key: string; request: AddLiveMeetingNoteRequest } | null>(null);
	const api = useApi();
	const client = useDataQueryClient();
	const speaker = kind === "speaker";
	const cloud = kind === "cloud";
	const canRequest = transcript.some((line) => line.timing) && !transcript.some((line) => line.timing?.speaker);
	const lines = transcript.flatMap(({ timing, text }) =>
		timing && timing.endMs > timing.startMs && text.length <= 900
			? [
					{
						key: JSON.stringify([timing.startMs, timing.endMs, timing.speaker?.number ?? 0, text]),
						label: `${formatMeetingTime(timing.startMs)} · ${text.slice(0, 52)}`,
						change: {
							startMs: timing.startMs,
							endMs: timing.endMs,
							previous: Number(timing.speaker?.number ?? 0),
							expectedText: text,
						},
					},
				]
			: [],
	);
	const selected = lines.find((item) => item.key === line);
	const corrected = speaker && selected && Number(text) !== selected.change.previous && /^[1-8]$/.test(text);
	const label = kind === "wechat" ? "sourceWechat" : "sourceExternal";
	const body = speaker || cloud ? "" : `${kind === "note" ? "" : `[${t(`meetingRecorder.${label}`)}] `}${text.trim()}`;
	const blocked = disabled || (cloud ? !canRequest : !text.trim() || (speaker && !corrected));
	async function submit() {
		if (busy || blocked) return;
		setBusy(true);
		setError(false);
		try {
			if (join && !(await join())) throw new Error("source_unavailable");
			const change = speaker && selected ? { ...selected.change, speaker: Number(text) } : null;
			const key = JSON.stringify([body, change, cloud]);
			if (pending.current?.key !== key)
				pending.current = {
					key,
					request: {
						clientNoteId: crypto.randomUUID(),
						text: body,
						...(cloud ? { cloudSpeakers: true as const } : {}),
						...(change ? { speakerCorrection: change } : {}),
					},
				};
			const note = await api.addLiveMeetingNote(id, pending.current.request);
			client.setQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (scene) =>
				scene?.meetingId === id && !scene.notes?.some((n) => n.id === note.id)
					? { ...scene, notes: [...(scene.notes ?? []), note] }
					: scene,
			);
			pending.current = null;
			setText("");
			setLine("");
			setKind("note");
			setOpen(false);
			saved();
		} catch {
			setError(true);
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="recording-context">
			<Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
				{t("meetingRecorder.addContext")}
			</Button>
			{open && (
				<fieldset disabled={busy}>
					<select
						aria-label={t("meetingRecorder.contextSource")}
						value={kind}
						onChange={(e) => {
							if (speaker || e.target.value === "speaker") setText("");
							setKind(e.target.value);
						}}
					>
						<option value="note">{t("meetingRecorder.sourceNote")}</option>
						<option value="wechat">{t("meetingRecorder.sourceWechat")}</option>
						<option value="external">{t("meetingRecorder.sourceExternal")}</option>
						{canRequest && <option value="cloud">{t("meetingRecorder.cloudSpeakers")}</option>}
						{lines.length > 0 && <option value="speaker">{t("meetingRecorder.sourceSpeaker")}</option>}
					</select>
					{speaker && (
						<select
							aria-label={t("meetingRecorder.correctLine")}
							value={selected ? line : ""}
							onChange={(e) => setLine(e.target.value)}
						>
							<option value="">{t("meetingRecorder.correctLine")}</option>
							{lines.map(({ key, label }) => (
								<option key={key} value={key}>
									{label}
								</option>
							))}
						</select>
					)}
					{cloud ? (
						<p>{t("meetingRecorder.cloudSpeakersInfo")}</p>
					) : speaker ? (
						<select
							aria-label={t("meetingRecorder.correctName")}
							value={text}
							onChange={(e) => setText(e.target.value)}
						>
							<option value="">{t("meetingRecorder.correctName")}</option>
							{Array.from({ length: 8 }, (_, i) => i + 1).map((number) => (
								<option key={number} value={number} disabled={selected?.change.previous === number}>
									{t("meetingRecorder.liveSpeaker", { number })}
								</option>
							))}
						</select>
					) : (
						<textarea
							aria-label={t("meetingRecorder.contextHint")}
							placeholder={t("meetingRecorder.contextHint")}
							value={text}
							maxLength={960}
							rows={2}
							onChange={(e) => setText(e.target.value)}
						/>
					)}
					{error && <small role="alert">{t("meetingRecorder.contextError")}</small>}
					<Button size="sm" disabled={blocked} onClick={() => void submit()}>
						{t(cloud ? "meetingRecorder.cloudSpeakersConfirm" : "meetingRecorder.contextSave")}
					</Button>
				</fieldset>
			)}
		</div>
	);
}
