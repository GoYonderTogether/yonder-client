import { useMemoryFile } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { memoryFormat } from "./memory-format.ts";
import { MemoryMarkdown } from "./memory-markdown.tsx";
import { MemoryError, MemoryLoading } from "./memory-status.tsx";

/** First sentence of the digest, without list marks or a repeat of the day above it. */
export function digestLead(content: string, date: string) {
	for (const raw of content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, "").split("\n")) {
		if (/^\s*(?:#|<!--|---)/u.test(raw)) continue;
		const line = raw
			.replace(/!?\[([^\]]*)\]\([^)]+\)/gu, "$1")
			.replace(/^[\s>]*(?:[-+*•]|\d+[.)、])\s+/u, "")
			.replace(/[*_`]/gu, "")
			.trim()
			.replace(/^(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})(?!\d)日?[\s：:，,·—-]*/u, (prefix, year, month, day) =>
				`${year ?? date.slice(0, 4)}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` === date ? "" : prefix,
			);
		if (line) return line.split(/(?<=[。！？])|(?<=[.!?])\s/u, 1)[0];
	}
}

export function DaySummary({ path, date }: { path: string; date: string }) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	const openFile = useOpenMemoryFile();
	const [open, setOpen] = useState(false);
	const file = useMemoryFile(path);
	const lead = digestLead(file.data?.content ?? "", date);
	const label = t("memory.daySummary");
	return (
		<>
			<button
				type="button"
				aria-expanded={side ? undefined : open}
				aria-label={lead ? `${label} · ${lead}` : label}
				onClick={() =>
					side ? openFile(path, `${memoryFormat.date(date, i18n.language, true)} · ${label}`) : setOpen(!open)
				}
				className="tl-day-summary"
			>
				<span className="tl-narration">{lead || label}</span>
				<ChevronRight size={15} aria-hidden className={open ? "rotate-90" : undefined} />
			</button>
			{open &&
				(file.error ? (
					<MemoryError error={file.error} retry={() => void file.refetch()} />
				) : file.data ? (
					<MemoryMarkdown file={file.data} onOpen={openFile} />
				) : (
					<MemoryLoading />
				))}
		</>
	);
}
