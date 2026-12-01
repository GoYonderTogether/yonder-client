import type { MemoryFileContent } from "@yonder/protocol";
import { useMemoryFile } from "@yonder/ui-data";
import { ChevronDown } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOpenMemoryFile } from "../memory-file-detail.tsx";
import { MemoryMarkdown } from "../memory-markdown.tsx";
import { MemoryError } from "../memory-status.tsx";

/** `[words](entry:<id>)` becomes an in-page jump, so a line of the summary can name the card it rests on. */
const ENTRY_LINK = /\]\(\s*entry:([^)\s]+)\s*\)/gu;

/**
 * A week's summary (§4.4): not a card. Two rules with the week's dates between them, the first line as
 * the week's main thread, then the change lines. Lines that cite a card jump to it; the file itself
 * opens from the heading. It stays within one phone screen, and 展开 shows the rest when it is longer.
 *
 * `content` is for the dev preview only: the words are drawn from the sample instead of a file fetch,
 * so the preview stands alone without an account.
 */
export function WeekSummary({
	path,
	range,
	content,
	onJump,
}: {
	path: string;
	range: string;
	content?: string;
	onJump?: ((id: string) => void) | undefined;
}) {
	const { t } = useTranslation();
	const file = useMemoryFile(content === undefined ? path : undefined);
	const openFile = useOpenMemoryFile();
	const [open, setOpen] = useState(false);
	const [long, setLong] = useState(false);
	const body = useRef<HTMLDivElement>(null);
	const section = useRef<HTMLElement>(null);
	const anchor = `memory-week-${path.split("/").pop()?.replace(/\.md$/, "")}`;
	const data = content === undefined ? file.data : previewFile(path, range, content);
	const ready = Boolean(data);
	useLayoutEffect(() => {
		if (ready && window.location.hash === `#${anchor}`) section.current?.scrollIntoView({ block: "start" });
	}, [ready, anchor]);
	// The first line is the week's main thread; the rest is drawn as Markdown under it.
	const { thread, rest } = useMemo(() => splitThread(data ? jumpLinks(data.content) : ""), [data]);
	// Measured, not assumed: a short week never gets a 展开 it does not need.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-measured whenever the words change.
	useLayoutEffect(() => {
		const element = body.current;
		if (!element || open) return;
		setLong(element.scrollHeight > element.clientHeight + 2);
	}, [open, rest]);
	const firstLine = data?.content.split("\n").find((line) => line.trim()) ?? "";
	const land = (id: string) => {
		if (onJump) onJump(id);
		else jumpTo(`memory-entry-${id}`);
	};
	if (content === undefined && file.error)
		return (
			<div className="tl-weekly">
				<MemoryError error={file.error} retry={() => void file.refetch()} />
			</div>
		);
	if (!data) return null;
	return (
		<section ref={section} id={anchor} className="tl-weekly" aria-label={t("memory.weekSummary")}>
			<p className="tl-weekly-range">
				<span aria-hidden />
				{range}
				<span aria-hidden />
			</p>
			{data && firstLine.includes("](entry:") ? (
				<div className="tl-weekly-thread">
					<MemoryMarkdown file={{ ...data, content: jumpLinks(firstLine) }} onOpen={openFile} onEntry={land} />
				</div>
			) : thread ? (
				<button type="button" className="tl-weekly-thread" onClick={() => openFile(path, t("memory.weekSummary"))}>
					{thread}
				</button>
			) : null}
			<div ref={body} className={open ? "tl-weekly-body" : "tl-weekly-body tl-weekly-clamped"}>
				<MemoryMarkdown file={{ ...data, content: rest }} onOpen={openFile} onEntry={land} />
			</div>
			{long || open ? (
				<button type="button" className="tl-weekly-more" aria-expanded={open} onClick={() => setOpen(!open)}>
					{open ? t("memory.weekSummaryCollapse") : t("memory.weekSummaryExpand")}
					<ChevronDown aria-hidden className={open ? "rotate-180" : undefined} />
				</button>
			) : null}
		</section>
	);
}

/** The shape `MemoryMarkdown` needs for a summary the preview supplies itself. Preview only. */
function previewFile(path: string, range: string, content: string): MemoryFileContent {
	return {
		path,
		title: range,
		kind: "digest",
		visibility: "private",
		updatedAt: "",
		updatedBy: "system",
		updatedByName: null,
		userEdited: false,
		draft: false,
		content,
		version: 1,
		sources: [],
		links: [],
		limit: { length: 65536, unit: "bytes" },
	};
}

/** Scroll to a cited card and flash it, so the line and the card it rests on read as one. */
function jumpTo(id: string) {
	const target = document.getElementById(id);
	if (!target) return;
	target.scrollIntoView({ block: "center", behavior: "smooth" });
	target.classList.add("memory-flash");
	window.setTimeout(() => target.classList.remove("memory-flash"), 1400);
}

const jumpLinks = (content: string) => content.replace(ENTRY_LINK, "](#memory-entry-$1)");

/**
 * The week's main thread and the lines under it. The thread is the first line that carries words, as
 * plain text (a cited card keeps only its label); the rest is the Markdown below it, so the first line
 * is not said twice.
 */
export function splitThread(content: string): { thread: string; rest: string } {
	const lines = content.split("\n");
	const index = lines.findIndex((line) => plainLine(line).length > 0);
	if (index === -1) return { thread: "", rest: "" };
	return {
		thread: plainLine(lines[index] ?? ""),
		rest: lines
			.slice(index + 1)
			.join("\n")
			.trim(),
	};
}

/** One line without its list or heading marks, and a link shown by its label alone. */
function plainLine(line: string): string {
	return line
		.replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
		.replace(/^[#>\-*\s]+/u, "")
		.trim();
}
