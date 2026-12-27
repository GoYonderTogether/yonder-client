import { useMemoryFile } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenMemoryFile } from "./memory-file-detail.tsx";
import { memoryFormat } from "./memory-format.ts";
import { MemoryMarkdown } from "./memory-markdown.tsx";
import { MemoryError } from "./memory-status.tsx";
import { quoteText } from "./timeline/timeline-metadata.ts";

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
				.replace(/^\s*(?:[-+*•]|\d+[.)、])\s+/u, "")
				.replace(/[*_`]/gu, "")
				.replace(/^\s*[★⭐]\ufe0f?\s*/u, "")
				.replace(/^\s*>\s*(.*)$/u, (_, text) => quoteText(text))
				.trim()
				.replace(/^(?:(\d{4})[-./年])?(\d{1,2})[-./月](\d{1,2})(?!\d)日?[\s：:，,·—-]*/u, (prefix, year, month, day) =>
					`${year ?? date.slice(0, 4)}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` === date ? "" : prefix,
				),
		)
		.filter(Boolean);
}

const sentenceBreak = /(?<=[。！？])(?![”」"])|(?<=[。！？][”」"])|(?<=[.!?])(?=\s)/u;
const firstSentence = (line: string) => line.split(sentenceBreak, 1)[0];

export function digestLead(content: string, date: string) {
	return firstSentence(digestLines(digestBody(content), date)[0] ?? "");
}

export function digestPreview(content: string, date: string, current: boolean) {
	const [intro = "", first] = digestBody(content).split(/^##[ \t]+/mu, 2);
	const lines = digestLines(intro, date);
	// A day made of sections alone still has a readable entry point.
	if (!lines.length && first) lines.push(...digestLines(first, date));
	const [line = "", next] = lines;
	const lead = current ? line : (firstSentence(line) ?? "");
	const second = next && firstSentence(next);
	const excerpt = second && quoteText(lead) !== quoteText(second) ? `${lead} ${second}` : lead;
	return excerpt.split(sentenceBreak, 2).join("");
}

export function DaySummary({
	path,
	date,
	context,
	current,
}: {
	path: string;
	date: string;
	context: string;
	current: boolean;
}) {
	const { t, i18n } = useTranslation();
	const side = useOptionalSidePanel();
	const openFile = useOpenMemoryFile();
	const [open, setOpen] = useState(false);
	const id = useId();
	const file = useMemoryFile(path);
	const lead = digestPreview(file.data?.content ?? "", date, current);
	const label = t(current ? "memory.summarySoFar" : "memory.daySummary");
	const title = [memoryFormat.date(date, i18n.language, true), label, context].filter(Boolean).join(" · ");
	if (file.error && !file.data) return <MemoryError error={file.error} retry={() => void file.refetch()} />;
	if (!file.data)
		return (
			<p role="status" className="tl-summary-loading flex items-center text-caption text-[var(--color-text-tertiary)]">
				{t("app.loading")}
			</p>
		);
	return (
		<>
			<button
				type="button"
				aria-expanded={side ? undefined : open}
				aria-controls={side ? undefined : id}
				aria-label={lead ? `${label} · ${lead}` : label}
				onClick={() => (side ? openFile(path, title) : setOpen(!open))}
				className="tl-day-summary tl-narration"
			>
				{current ? <span className="tl-summary-status">{label}</span> : null}
				{lead || (!current && file.data.title)}
			</button>
			{!side && (
				<div id={id} hidden={!open}>
					{open && (
						<>
							{context ? <p className="memory-digest">{context}</p> : null}
							<MemoryMarkdown file={file.data} onOpen={openFile} />
						</>
					)}
				</div>
			)}
		</>
	);
}
