import { ArrowUpRight, Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { pcm16WavDurationMs } from "../../lib/browser-meeting-wav.ts";
import { previewKind } from "../../preview/file-kind.ts";
import { attachmentSearchDetail } from "../conversation-search-media.tsx";
import { MessageAttachments } from "../message-attachments.tsx";
import { VoiceMessage } from "../voice-message.tsx";
import { embeddedUrl } from "./record-links.ts";
import { isVoiceClip } from "./record-preview.ts";
import type { PersonalRecord } from "./records-api.ts";
import "./recall-media.css";

function safeLink(url: string | undefined) {
	if (!url) return;
	try {
		const link = new URL(url);
		if ((link.protocol === "https:" || link.protocol === "http:") && !link.username && !link.password) return link;
	} catch {
		return;
	}
}

export function RecordMedia({ record, feed = false }: { record: PersonalRecord; feed?: boolean }) {
	const { t } = useTranslation();
	const url = embeddedUrl(record) ? undefined : safeLink(record.url);
	if (!url && !record.attachments.length) return null;
	const images = record.attachments.filter((a) => previewKind(a) === "image");
	const limit = feed ? 9 : images.length;
	const voices = record.kind === "note" ? record.attachments.filter(isVoiceClip) : [];
	const files = record.attachments.filter((a) => previewKind(a) !== "image" && !voices.includes(a));
	return (
		<div className="recall-media">
			{images.length > 0 && (
				<div className="recall-grid-photos" data-count={images.length}>
					<MessageAttachments attachments={images} stackImages={false} imageLimit={feed ? limit : undefined} />
					{images.length > limit && (
						<span className="record-photo-count" aria-hidden>
							+{images.length - limit}
						</span>
					)}
				</div>
			)}
			{voices.map((attachment) => (
				<VoiceMessage
					key={attachment.id}
					attachment={attachment}
					durationMs={pcm16WavDurationMs(attachment.size)}
					self={false}
					showProgress={feed}
				/>
			))}
			{files.length > 0 && (
				<MessageAttachments attachments={files} describeFile={feed ? attachmentSearchDetail : undefined} />
			)}
			{url && (
				<a
					href={url.href}
					rel="noreferrer noopener"
					target="_blank"
					title={url.href}
					aria-label={`${t("recall.website")} · ${url.hostname}`}
				>
					<Link2 size={16} />
					<span>{url.hostname}</span>
					<ArrowUpRight size={15} />
				</a>
			)}
		</div>
	);
}
