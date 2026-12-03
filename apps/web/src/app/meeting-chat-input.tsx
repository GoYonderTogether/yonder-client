import { Button } from "@yonder/ui-components";
import { ArrowUp, Check } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** A quick note goes to the recording timeline. The legacy chat entry still sends to the Bot. */
export function MeetingChatInput({
	onSend,
	recordingNote = false,
}: {
	onSend: (text: string, clientNoteId: string) => Promise<void>;
	recordingNote?: boolean;
}) {
	const { t } = useTranslation();
	const inputLabel = t(recordingNote ? "meetingRecorder.quickNote" : "meetingRecorder.recordingDuringChat");
	const ActionIcon = recordingNote ? Check : ArrowUp;
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState(false);
	const draft = useRef<{ text: string; id: string }>(null);
	const trimmed = text.trim();
	async function submit() {
		if (!trimmed || sending) return;
		setSending(true);
		setFailed(false);
		try {
			if (draft.current?.text !== trimmed) draft.current = { text: trimmed, id: crypto.randomUUID() };
			await onSend(trimmed, draft.current.id);
			draft.current = null;
			setText("");
		} catch {
			setFailed(true);
		} finally {
			setSending(false);
		}
	}
	return (
		<div className="meeting-chat-input">
			<textarea
				rows={1}
				value={text}
				readOnly={sending}
				aria-label={inputLabel}
				placeholder={inputLabel}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
						event.preventDefault();
						void submit();
					}
				}}
			/>
			<Button
				size="sm"
				aria-label={t(recordingNote ? "app.save" : "meetingRecorder.sendToBot")}
				disabled={!trimmed || sending}
				loading={sending}
				onClick={() => void submit()}
			>
				<ActionIcon size={16} aria-hidden="true" />
			</Button>
			{failed ? (
				<p role="alert" className="meeting-chat-input-error">
					{t(recordingNote ? "meetingRecorder.noteSaveFailed" : "chat.sendFailed")}
				</p>
			) : null}
		</div>
	);
}
