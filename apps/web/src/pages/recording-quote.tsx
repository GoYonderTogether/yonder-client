import { formatMeetingTime } from "@yonder/protocol";
import { type CachedMessage, chatCacheGeneration, useData } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { recordingSentenceHash } from "../app/product-links.ts";
import { parseRecordingLink, type RecordingRef, RecordingReference } from "./recording-reference.tsx";
import { SourceTag } from "./source-tag.tsx";

// A link alone never requests a transcript. Only the server-authored message can carry this marker.
export function recordingQuoteContent(message: CachedMessage, ownerId: string, reply: (() => void) | undefined) {
	const reference = message.recordingQuote?.reference;
	if (
		typeof reference !== "string" ||
		message.senderKind !== "bot" ||
		message.type !== "text" ||
		message.recalled ||
		message.editedAt ||
		message.streaming ||
		message.pending ||
		message.sendFailed ||
		!message.body
	)
		return null;
	const target = parseRecordingLink(reference);
	if (!target?.version || target.href !== reference) return null;
	const label = formatMeetingTime(target.startMs);
	const link = `[${label}](${reference})`;
	if (message.body !== link && !message.body.endsWith(`\n\n${link}`)) return null;
	const summary = message.body.slice(0, -link.length).trim();
	if (summary.includes(reference)) return null;
	return (
		<RecordingQuote
			key={`${ownerId}/${message.id}/${message.version}/${reference}`}
			messageId={message.id}
			conversationId={message.conversationId}
			target={target}
			label={label}
			reply={reply}
			summary={summary && recordingSentenceHash(summary) !== target.version ? summary : ""}
		/>
	);
}

function RecordingQuote({
	messageId,
	conversationId,
	target: { href, startMs, recordingId, version },
	label,
	summary,
	reply,
}: {
	messageId: string;
	conversationId: string;
	target: RecordingRef;
	label: string;
	summary: string;
	reply: (() => void) | undefined;
}) {
	const { api, realtime } = useData();
	const { t } = useTranslation();
	const [text, setText] = useState<string | null>();
	useEffect(() => {
		const generation = chatCacheGeneration();
		let pending: AbortController | undefined;
		let revoked = false;
		function refresh() {
			if (revoked) return;
			pending?.abort();
			setText(undefined);
			if (generation !== chatCacheGeneration() || document.hidden) return;
			pending = new AbortController();
			const { signal } = pending;
			void api.recordingQuote(messageId, signal).then(
				(value) => {
					if (signal.aborted || generation !== chatCacheGeneration()) return;
					setText(
						value?.reference === href &&
							value.startMs === startMs &&
							typeof value.text === "string" &&
							value.text.trim() &&
							recordingSentenceHash(value.text) === version
							? value.text
							: null,
					);
				},
				() => {
					if (!signal.aborted) setText(null);
				},
			);
		}
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (
				event.type === "session.revoked" ||
				(event.type === "conversation.removed" && event.conversationId === conversationId) ||
				(event.type === "message.removed" && event.messageId === messageId) ||
				(event.type === "message.updated" && event.message.id === messageId && event.message.recalled)
			) {
				revoked = true;
				pending?.abort();
				setText(null);
			} else if (
				event.type === "memory.changed" ||
				(event.type === "conversation.state_changed" && event.itemId === recordingId) ||
				(event.type === "message.updated" && event.message.meeting?.id === recordingId)
			)
				refresh();
		});
		refresh();
		document.addEventListener("visibilitychange", refresh);
		return () => {
			pending?.abort();
			unsubscribe();
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [api, realtime, messageId, conversationId, href, startMs, recordingId, version]);

	return (
		<div className="message-content" data-recording-quote="">
			{summary && <p className="message-content-block message-content-paragraph whitespace-pre-wrap">{summary}</p>}
			<p className="message-content-block message-content-paragraph">
				{text === null ? (
					<>
						{t("chat.recordingQuoteUnavailable")} <SourceTag origin="recording" label={label} />
					</>
				) : (
					<>
						{text && (
							<q
								style={{
									color: "color-mix(in srgb, var(--color-text-secondary) 62%, var(--color-accent-text))",
									quotes: /^“.*”$/su.test(text.trim()) ? "none" : '"“" "”"',
								}}
							>
								<span className="whitespace-pre-wrap">{text}</span>
							</q>
						)}{" "}
						<RecordingReference href={href} label={label} wrap={false} quote={{ text, reply }} />
					</>
				)}
			</p>
		</div>
	);
}
