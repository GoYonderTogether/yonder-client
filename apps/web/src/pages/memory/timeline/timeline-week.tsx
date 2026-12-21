import type { MemoryFileContent } from "@yonder/protocol";
import { useMemoryFile } from "@yonder/ui-data";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { digestLead } from "../memory-day-summary.tsx";
import { useOpenMemoryFile } from "../memory-file-detail.tsx";
import { MemoryMarkdown } from "../memory-markdown.tsx";
import { MemoryError, MemoryLoading } from "../memory-status.tsx";

/** `[words](entry:<id>)` becomes an in-page jump, so a line of the summary can name the card it rests on. */
const ENTRY_LINK = /\]\(\s*entry:([^)\s]+)\s*\)/gu;

/** Show the week's takeaway in place. Opening it replaces the excerpt with the linked Markdown. */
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
	const file = useMemoryFile(content === undefined ? path : undefined);
	const openFile = useOpenMemoryFile();
	const section = useRef<HTMLElement>(null);
	const data = content === undefined ? file.data : previewFile(path, range, content);
	useLayoutEffect(() => {
		if (!linked) return;
		setOpen(true);
		section.current?.scrollIntoView({ block: "start" });
	}, [linked]);
	const label = `${t("memory.weekSummary")} · ${range}`;
	const lead = !open && data ? digestLead(data.content, "") : undefined;
	return (
		<section ref={section} id={anchor} className="tl-weekly" aria-label={label}>
			<button
				type="button"
				className="tl-weekly-toggle"
				aria-label={label}
				aria-describedby={lead ? `${anchor}-lead` : undefined}
				aria-expanded={open}
				aria-controls={`${anchor}-body`}
				onClick={() => setOpen(!open)}
			>
				<span className="tl-weekly-label">
					<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
						<rect
							x="3"
							y="6"
							width="19"
							height="22"
							rx="4"
							transform="rotate(-13 12 17)"
							fill="var(--color-memory-chat)"
						/>
						<rect
							x="10"
							y="4"
							width="19"
							height="22"
							rx="4"
							transform="rotate(10 19 15)"
							fill="var(--color-memory-ai)"
						/>
						<rect x="7" y="7" width="19" height="22" rx="4" fill="var(--color-accent)" />
						<path d="M12 14h9m-9 5h6" stroke="var(--color-text-inverse)" strokeWidth="2" strokeLinecap="round" />
					</svg>
					<span>
						<strong>{t("memory.weekSummary")}</strong>
						{range}
					</span>
					<ChevronDown size={17} className="tl-weekly-action" aria-hidden />
				</span>
				{lead ? (
					<span className="tl-weekly-lead" id={`${anchor}-lead`}>
						{lead}
					</span>
				) : null}
			</button>
			<div className="tl-weekly-body memory-document" id={`${anchor}-body`} hidden={!open}>
				{!open ? null : data ? (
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
