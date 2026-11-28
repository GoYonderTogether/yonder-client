import { Button } from "@yonder/ui-components";
import { ArrowUp } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * The phone's only composer while the recording panel is full screen (DESIGN 3.2 / A6): a message
 * sent here goes to the same conversation the recording belongs to, so the Bot reads it as any
 * other line in that chat. Desktop shows the chat on the left instead and never renders this.
 */
export function MeetingChatInput({ onSend }: { onSend: (text: string) => Promise<void> }) {
	const { t } = useTranslation();
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState(false);
	const trimmed = text.trim();
	async function submit() {
		if (!trimmed || sending) return;
		setSending(true);
		setFailed(false);
		try {
			await onSend(trimmed);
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
				aria-label={t("meetingRecorder.recordingDuringChat")}
				placeholder={t("meetingRecorder.recordingDuringChat")}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						void submit();
					}
				}}
			/>
			<Button
				size="sm"
				aria-label={t("meetingRecorder.sendToBot")}
				disabled={!trimmed || sending}
				loading={sending}
				onClick={() => void submit()}
			>
				<ArrowUp size={16} aria-hidden="true" />
			</Button>
			{failed ? (
				<p role="alert" className="meeting-chat-input-error">
					{t("chat.sendFailed")}
				</p>
			) : null}
		</div>
	);
}
