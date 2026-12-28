import { ArrowUpRight, Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { previewKind } from "../../preview/file-kind.ts";
import { MessageAttachments } from "../message-attachments.tsx";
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

export function RecordMedia({ record }: { record: PersonalRecord }) {
	const { t } = useTranslation();
	const url = safeLink(record.url);
	if (!url && !record.attachments.length) return null;
	const images = record.attachments.filter((a) => previewKind(a) === "image");
	const files = record.attachments.filter((a) => previewKind(a) !== "image");
	return (
		<div className="recall-media">
			{images.length > 0 && (
				<div className="recall-grid-photos" data-count={images.length}>
					<MessageAttachments attachments={images} stackImages={false} />
				</div>
			)}
			{files.length > 0 && <MessageAttachments attachments={files} />}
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
