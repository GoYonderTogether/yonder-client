import { formatMeetingTime, type MeetingRecord, parseMeetingTranscript } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useConversations, usePerson, useSendMessage } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { Share2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isPeopleConversation } from "../app/conversation-path.ts";
import { useMediaQuery } from "../app/use-media-query.ts";
import { useAppNotice } from "../features/shared/notice.tsx";

const zh = {
	share: "分享摘录",
	recipient: "选择一位联系人",
	line: "选择一段原话",
	hint: "双方会在「人」中收到下方这段文字。不会附上录音、私聊或笔记，也不会同步后续修改。",
	send: "确认发送",
	sent: "摘录已发到双方的聊天",
	failed: "未确认送达，请先查看聊天再决定是否重试。",
	empty: "暂无可用的双人聊天",
	speaker: "说话人",
	review: "核对要发送的文字",
};
const en = {
	share: "Share excerpt",
	recipient: "Choose a contact",
	line: "Select a quote",
	hint: "Only the text below will appear in your shared People chat. No audio, private messages, notes or subsequent edits are included.",
	send: "Confirm and send",
	sent: "Excerpt sent to the shared chat",
	failed: "Delivery unconfirmed. Check the chat before retrying.",
	empty: "No available direct chats",
	speaker: "Speaker",
	review: "Review text before sending",
};

export function MeetingExcerpt({ meeting }: { meeting: MeetingRecord }) {
	const { i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const copy = i18n.language.startsWith("zh") ? zh : en;
	return (
		<>
			<Button size="sm" variant="ghost" aria-label={copy.share} title={copy.share} onClick={() => setOpen(true)}>
				<Share2 size={16} aria-hidden />
			</Button>
			{open && <ExcerptDialog meeting={meeting} copy={copy} dismiss={() => setOpen(false)} />}
		</>
	);
}

function ExcerptDialog({ meeting, copy, dismiss }: { meeting: MeetingRecord; copy: typeof zh; dismiss: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const narrow = useMediaQuery("(max-width: 40rem)");
	const person = usePerson();
	const chats = useConversations();
	const notice = useAppNotice();
	const [target, setTarget] = useState("");
	const [body, setBody] = useState("");
	const [index, setIndex] = useState("");
	const [failed, setFailed] = useState(false);
	const attempt = useRef<{ target: string; body: string; nonce: string } | null>(null);
	const sending = useRef(false);
	const recipients =
		chats.data?.items.flatMap((c) => {
			if (
				!person ||
				c.kind !== "direct" ||
				c.hiddenFromMessages ||
				!isPeopleConversation(c) ||
				!c.members.some((m) => m.memberId === person.id)
			)
				return [];
			const peer = c.members.find((m) => m.memberId !== person.id);
			return peer ? [{ id: c.id, label: `${peer.displayName} · @${peer.handle}` }] : [];
		}) ?? [];
	const recipient = recipients.find((c) => c.id === target);
	const send = useSendMessage(recipient?.id ?? null, person?.id);
	const quotes = useMemo(
		() =>
			parseMeetingTranscript(meeting.transcript).flatMap((line) => {
				if (!line.text.trim() || line.startMs === null) return [];
				const speaker = line.speaker ? t("meetingRecorder.scopedSpeaker", { ...line.speaker }) : "";
				return [`[${formatMeetingTime(line.startMs)}] ${speaker} ${line.text}`.trim()];
			}),
		[meeting.transcript, t],
	);
	const text = body.trim();
	const valid = recipient && text && text.length <= 2000 && chats.isSuccess && !send.isPending;
	async function submit() {
		if (!valid || !recipient || sending.current) return;
		sending.current = true;
		setFailed(false);
		if (attempt.current?.target !== recipient.id || attempt.current.body !== text)
			attempt.current = { target: recipient.id, body: text, nonce: crypto.randomUUID() };
		try {
			await send.mutateAsync({ type: "text", recordingId: null, body: text, clientNonce: attempt.current.nonce });
			notice({ key: "meeting-excerpt", text: copy.sent });
			dismiss();
		} catch {
			setFailed(true);
		} finally {
			sending.current = false;
		}
	}
	const field =
		"w-full min-w-0 rounded-[var(--radius-control-sm)] border border-[var(--color-border)] bg-[var(--color-bg-card)] p-[var(--spacing-3)]";
	return (
		<Overlay
			open
			mode={narrow ? "mobile" : mode}
			size={narrow ? "wide" : "landscape"}
			title={copy.share}
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			onClose={() => {
				if (!sending.current) dismiss();
			}}
		>
			<fieldset disabled={send.isPending} className="flex min-w-0 flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
				<select
					className={field}
					value={recipient?.id ?? ""}
					aria-label={copy.recipient}
					onChange={(e) => setTarget(e.target.value)}
				>
					<option value="">
						{chats.isLoading ? t("app.loading") : recipients.length ? copy.recipient : copy.empty}
					</option>
					{recipients.map((r) => (
						<option key={r.id} value={r.id}>
							{r.label}
						</option>
					))}
				</select>
				{quotes.length > 0 && (
					<select
						aria-label={copy.line}
						className={field}
						value={index}
						onChange={(e) => {
							setIndex(e.target.value);
							setBody(e.target.value ? (quotes[Number(e.target.value)] ?? "") : "");
						}}
					>
						<option value="">{copy.line}</option>
						{quotes.map((q, i) => (
							<option key={q} value={i}>
								{q.slice(0, 90)}
							</option>
						))}
					</select>
				)}
				<textarea
					aria-label={copy.review}
					placeholder={copy.review}
					className={field}
					value={body}
					rows={4}
					maxLength={2000}
					onChange={(e) => setBody(e.target.value)}
				/>
				<p className="text-caption text-[var(--color-text-secondary)]">{copy.hint}</p>
				{failed && <p role="alert">{copy.failed}</p>}
				<div className="flex justify-end gap-[var(--spacing-2)]">
					<Button disabled={send.isPending} onClick={dismiss}>
						{t("app.cancel")}
					</Button>
					<Button variant="primary" loading={send.isPending} disabled={!valid} onClick={() => void submit()}>
						{copy.send}
					</Button>
				</div>
			</fieldset>
		</Overlay>
	);
}
