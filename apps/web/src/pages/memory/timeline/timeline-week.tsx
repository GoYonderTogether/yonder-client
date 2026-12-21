import type { MemoryFileContent } from "@yonder/protocol";
import { useMemoryFile } from "@yonder/ui-data";
import { CalendarRange, ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { useOpenMemoryFile } from "../memory-file-detail.tsx";
import { MemoryMarkdown } from "../memory-markdown.tsx";
import { MemoryError, MemoryLoading } from "../memory-status.tsx";

/** `[words](entry:<id>)` becomes an in-page jump, so a line of the summary can name the card it rests on. */
const ENTRY_LINK = /\]\(\s*entry:([^)\s]+)\s*\)/gu;

/** The date range stays visible. Fetch the full digest only on request or on a weekly deep link. */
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
	const anchor = `memory-week-${path.split("/").pop()?.replace(/\.md$/, "")}`;
	const linked = (useLocation().hash || window.location.hash) === `#${anchor}`;
	const [open, setOpen] = useState(linked);
	const file = useMemoryFile(open && content === undefined ? path : undefined);
	const openFile = useOpenMemoryFile();
	const section = useRef<HTMLElement>(null);
	const data = content === undefined ? file.data : previewFile(path, range, content);
	useLayoutEffect(() => {
		if (!linked) return;
		setOpen(true);
		section.current?.scrollIntoView({ block: "start" });
	}, [linked]);
	const label = `${t("memory.weekSummary")} · ${range}`;
	return (
		<section ref={section} id={anchor} className="tl-weekly" aria-label={label}>
			<button type="button" className="tl-weekly-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
				<CalendarRange size={16} aria-hidden />
				<span>{label}</span>
				<ChevronDown size={15} aria-hidden className={open ? "rotate-180" : undefined} />
			</button>
			{open ? (
				<div className="tl-weekly-body">
					{data ? (
						<>
							<MemoryMarkdown
								file={{ ...data, content: jumpLinks(data.content) }}
								onOpen={openFile}
								onEntry={onJump ?? ((id) => jumpTo(`memory-entry-${id}`))}
							/>
							{content === undefined ? (
								<button type="button" className="tl-weekly-file" onClick={() => openFile(path, label)}>
									{t("memory.memoirOriginal")}
									<ChevronRight size={14} aria-hidden />
								</button>
							) : null}
						</>
					) : file.error ? (
						<MemoryError error={file.error} retry={() => void file.refetch()} />
					) : (
						<MemoryLoading />
					)}
				</div>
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
