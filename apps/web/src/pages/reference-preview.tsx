import { formatMeetingTime } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AskMainBot } from "../app/ask-main-bot.tsx";
import { productTarget } from "../app/product-links.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { copyText } from "../lib/clipboard.ts";
import { messagePreview } from "./message-preview.ts";
import { recordingSentence, recordingSentences } from "./recording-sentence.ts";

export function selectedSource(element: HTMLElement | null, source: string) {
	const selection = window.getSelection();
	if (!selection?.rangeCount || !element?.contains(selection.getRangeAt(0).commonAncestorContainer)) return source;
	return selection.toString().trim() || source;
}

// Only an explicit preview reads private content. A chat link must resolve inside its named conversation.
export async function previewText(api: Pick<ReturnType<typeof useApi>, "meeting" | "messages">, href: string) {
	const target = productTarget(href);
	if (target?.recordingId && target.startMs !== undefined) {
		const record = await api.meeting(target.recordingId);
		if (record.id !== target.recordingId) return null;
		return recordingSentence(recordingSentences(record), target.startMs, target.version)?.text ?? null;
	}
	if (target?.conversation && target.message) {
		let cursor: string | undefined;
		// Bound the read; the original conversation can load older history.
		for (let i = 0; i < 3; i++) {
			const page = await api.messages(target.conversation, cursor, { markRead: false });
			const hit = page.items.find((m) => m.id === target.message && m.conversationId === target.conversation);
			if (hit) return hit.recalled || hit.streaming ? null : hit.body;
			if (!page.nextCursor || !page.hasMore) break;
			cursor = page.nextCursor;
		}
	}
	return null;
}

export type InlineRecordingQuote = { text: string | undefined; reply: (() => void) | undefined };

export function ReferencePreview({
	href,
	ask,
	onClose,
	onOpen,
	quote,
}: {
	href: string;
	ask: AskMainBot;
	onClose: () => void;
	onOpen: () => void;
	quote?: InlineRecordingQuote | undefined;
}) {
	const api = useApi();
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const notice = useAppNotice();
	const [preview, setSource] = useState<string | null>();
	const source = quote ? quote.text : preview;
	const inline = Boolean(quote);
	const content = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		// The message already verifies this sentence. Never fall back to reading the whole recording.
		if (inline) return;
		let active = true;
		setSource(undefined);
		void previewText(api, href).then(
			(value) => {
				if (active) setSource(value?.trim() || null);
			},
			() => {
				if (active) setSource(null);
			},
		);
		return () => {
			active = false;
		};
	}, [api, href, inline]);
	const start = productTarget(href)?.startMs;
	const readable = source && start === undefined ? messagePreview(source) || source : source;
	const title = start === undefined ? t("chat.previewReference") : formatMeetingTime(start);
	return (
		<Overlay
			open
			title={title}
			mode={mode}
			onClose={onClose}
			size="alert"
			mobilePresentation="sheet"
			closeLabel={t("app.close")}
			mobileBackLabel={t("app.back")}
			footer={
				<>
					<Button
						variant="secondary"
						onClick={() => {
							onClose();
							onOpen();
						}}
					>
						{t("chat.seeReference")}
					</Button>
					{source && (
						<Button
							variant="primary"
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => {
								const selected = selectedSource(content.current, "");
								onClose();
								if (quote?.reply && !selected) return quote.reply();
								const text = selected || (quote ? t("memory.sourceMeeting") : readable || source);
								ask({ text, href, title: start === undefined ? t("chat.seeReference") : title }, true);
							}}
						>
							{t("chat.askReference")}
						</Button>
					)}
				</>
			}
		>
			<div className="p-[var(--spacing-4)]">
				<p ref={content} className="select-text whitespace-pre-wrap wrap-anywhere">
					{source === undefined ? t("app.loading") : readable || t("chat.quoteUnavailable")}
				</p>
				{source && (
					<Button
						variant="link"
						onClick={() =>
							void copyText(source, { fallback: true }).then((ok) =>
								notice({
									key: "copy-reference",
									tone: ok ? "success" : "error",
									text: t(ok ? "app.copied" : "landing.copyFailed"),
								}),
							)
						}
					>
						{t("chat.referenceBody")}
					</Button>
				)}
			</div>
		</Overlay>
	);
}
