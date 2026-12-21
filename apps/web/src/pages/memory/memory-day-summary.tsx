import { useMemoryFile } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { memoryFormat } from "./memory-format.ts";
import { MemoryMarkdown } from "./memory-markdown.tsx";
import { MemoryError, MemoryLoading } from "./memory-status.tsx";
import { DigestSection } from "./timeline/digest-sections.tsx";

/** Front matter is metadata. A later horizontal rule keeps the rest in the full document. */
function digestBody(content: string) {
	return (
		content
			.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, "")
			.split(/^---[ \t]*\r?$/mu, 1)[0]
			?.trim() ?? ""
	);
}

function digestLines(content: string, date: string) {
	return content
		.split("\n")
		.filter((line) => !/^\s*(?:#|<!--|---)/u.test(line))
		.map((raw) =>
			raw
				.replace(/!?\[([^\]]*)\]\([^)]+\)/gu, "$1")
				.replace(/^[\s>]*(?:[-+*•]|\d+[.)、])\s+/u, "")
				.replace(/[*_`]/gu, "")
				.trim()
				.replace(/^(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})(?!\d)日?[\s：:，,·—-]*/u, (prefix, year, month, day) =>
					`${year ?? date.slice(0, 4)}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` === date ? "" : prefix,
				),
		)
		.filter(Boolean);
}

const firstSentence = (line: string) => line.split(/(?<=[。！？])|(?<=[.!?])\s/u, 1)[0];

export function digestLead(content: string, date: string) {
	return firstSentence(digestLines(digestBody(content), date)[0] ?? "");
}

export function DaySummary({ path, date, heading }: { path: string; date: string; heading: ReactNode }) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	const openFile = useOpenMemoryFile();
	const [open, setOpen] = useState(false);
	const id = useId();
	const file = useMemoryFile(path);
	const [intro = "", ...sections] = digestBody(file.data?.content ?? "").split(/^##[ \t]+/mu);
	const lines = digestLines(intro, date);
	const lead = firstSentence(lines[0] ?? "");
	const label = t("memory.daySummary");
	const structured = sections.length > 0;
	return (
		<div className="tl-digest">
			<div className={structured ? "tl-digest-head" : undefined}>
				{heading}
				<button
					type="button"
					aria-expanded={side ? undefined : open}
					aria-controls={side ? undefined : id}
					aria-label={lead ? `${label} · ${lead}` : label}
					onClick={() =>
						side ? openFile(path, `${memoryFormat.date(date, i18n.language, true)} · ${label}`) : setOpen(!open)
					}
					className="tl-day-summary"
				>
					{!structured && lead ? (
						<span className="tl-narration">
							{lead} {lines[1] && firstSentence(lines[1])}
						</span>
					) : null}
					<span className="tl-digest-action">
						{label}
						<ChevronRight size={15} aria-hidden className={open ? "rotate-90" : undefined} />
					</span>
				</button>
			</div>
			{structured && lines.length ? <p className="tl-digest-intro">{lines.join(" ")}</p> : null}
			{structured ? (
				<ol className="tl-blocks">
					{[...new Set(sections.map((section) => section.trim()).filter(Boolean))].map((section) => (
						<DigestSection key={section} section={section} />
					))}
				</ol>
			) : null}
			{!side ? (
				<div id={id} hidden={!open}>
					{open &&
						(file.error ? (
							<MemoryError error={file.error} retry={() => void file.refetch()} />
						) : file.data ? (
							<MemoryMarkdown file={file.data} onOpen={openFile} />
						) : (
							<MemoryLoading />
						))}
				</div>
			) : null}
		</div>
	);
}
