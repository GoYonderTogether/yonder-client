import { formatMeetingTime } from "@yonder/protocol";
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageContent } from "../../pages/message-content.tsx";
import type { LiveTimelineItem } from "./live-transcript.ts";
import { MeetingReading } from "./meeting-transcript-scroll.tsx";

function codeBlock(_language: string | undefined, text: string) {
	return (
		<pre className="message-content-block">
			<code>{text}</code>
		</pre>
	);
}

export function MeetingChatLine({
	item,
	onOpen,
}: {
	item: Extract<LiveTimelineItem, { kind: "message" }>;
	onOpen?: ((messageId: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const self = item.sender === "owner";
	const id = useId();
	const body = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [overflow, setOverflow] = useState(false);
	const pause = useContext(MeetingReading);
	useLayoutEffect(() => {
		if (expanded) pause?.();
	}, [expanded, pause]);

	// Like search previews, use rendered lines, independent of markup and the current pane width.
	useLayoutEffect(() => {
		const box = body.current;
		const content = box?.firstElementChild;
		if (!box || !content || !item.text) return;
		function measure() {
			if (!box?.clientHeight || !content) return;
			const limit = parseFloat(getComputedStyle(box).lineHeight) * 4;
			const clipped = content.getBoundingClientRect().height > limit + 1;
			setOverflow(clipped);
			const bottom = box.getBoundingClientRect().bottom;
			for (const control of content.querySelectorAll<HTMLElement>("a,button,input,[tabindex]")) {
				control.toggleAttribute("inert", !expanded && clipped && control.getBoundingClientRect().bottom > bottom + 1);
			}
		}
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(content);
		return () => observer.disconnect();
	}, [expanded, item.text]);
	const time = <time>{formatMeetingTime(item.atMs)}</time>;
	return (
		<div className="meeting-transcript-message-row" data-self={self || undefined}>
			<div className="meeting-message-meta">
				<span>{t(self ? "nav.me" : "bots.title")}</span>
				{onOpen ? (
					<button type="button" aria-label={t("meetingRecorder.jumpToChat")} onClick={() => onOpen(item.messageId)}>
						{time}
						<ArrowUpRight size={14} aria-hidden="true" />
					</button>
				) : (
					time
				)}
				{overflow && (
					<button
						type="button"
						aria-controls={id}
						aria-expanded={expanded}
						aria-label={t(expanded ? "meetingRecorder.collapseMessage" : "meetingRecorder.expandMessage")}
						onClick={() => setExpanded(!expanded)}
					>
						{t(expanded ? "messages.collapseResult" : "messages.expandResult")}
						{expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
					</button>
				)}
			</div>
			<div className="meeting-transcript-message">
				<div
					ref={body}
					id={id}
					className="meeting-message-body"
					data-expanded={expanded || undefined}
					data-clipped={(!expanded && overflow) || undefined}
				>
					<div>
						<MessageContent body={item.text} fromPerson={self} renderCodeBlock={codeBlock} />
					</div>
				</div>
			</div>
		</div>
	);
}
