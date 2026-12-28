import type { MemoryEntry, MemorySource } from "@yonder/protocol";
import { RecordingGlyph } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { recordingDuration } from "../../../features/meetings/index.ts";
import { SourceTag } from "../../source-tag.tsx";
import type { EntryActions } from "../memory-actions.ts";
import { memoryFormat } from "../memory-format.ts";
import { Material, uniqueMaterials } from "../memory-material.tsx";
import { hasSourceAction, importedMessageTag, sourceOrigin } from "../memory-source.tsx";
import { brandOfQuoteSource } from "./timeline-quote.tsx";

function Source({ source, entry, actions }: { source: MemorySource; entry: MemoryEntry; actions: EntryActions }) {
	const { i18n } = useTranslation();
	const tag = importedMessageTag(source, entry.sources);
	if (tag) return <li className="min-w-0 max-w-full">{tag}</li>;
	const { target, messageAt } = source;
	const title = source.title.trim() === entry.title ? "" : source.title.trim();
	const stamp =
		target?.type === "conversation" && messageAt && Number.isFinite(Date.parse(messageAt))
			? memoryFormat.time(messageAt, i18n.language)
			: "";
	return (
		<li className="min-w-0 max-w-full">
			<SourceTag
				origin={sourceOrigin(source)}
				label={[title, stamp].filter(Boolean).join(" · ")}
				onClick={target ? () => actions.onSource(target, source.meetingId, source.title) : undefined}
			/>
		</li>
	);
}

/** A single shortcut per origin. The full list remains in the opened entry. */
export function TimelineInline({ entry, actions }: { entry: MemoryEntry; actions: EntryActions }) {
	const { t } = useTranslation();
	const recording = entry.sources.find((source) => source.kind === "meeting" && source.meetingId);
	const materials = uniqueMaterials(entry);
	const files = materials.filter((material) => material.attachment || material.url?.startsWith("https://")).slice(0, 2);
	const remaining = materials.length - files.length;
	const quoted = entry.quote && brandOfQuoteSource(entry.quote.source);
	const sources = new Map<string, MemorySource>();
	for (const source of entry.sources) {
		if (
			source.meetingId ||
			(!source.record && !source.origin && source.kind !== "task" && source.target?.type !== "conversation")
		)
			continue;
		if (
			!hasSourceAction(source) &&
			((source.origin === "location" && (entry.place || entry.location)) ||
				(source.origin === "document" && files.some((file) => file.kind === "doc")) ||
				(source.origin === "photo" && entry.media.length) ||
				(source.origin === "recording" && recording) ||
				(quoted && (source.origin === quoted || (quoted === "wechat" && source.origin === "wechat-moments"))))
		)
			continue;
		const key = source.record?.eventId ?? source.origin ?? source.kind;
		const previous = sources.get(key);
		if (!previous || (hasSourceAction(source) && !hasSourceAction(previous))) sources.set(key, source);
	}
	if (!recording && !materials.length && !sources.size) return null;
	return (
		<>
			{sources.size ? (
				<ul className="memory-citations">
					{[...sources].map(([key, source]) => (
						<Source key={key} source={source} actions={actions} entry={entry} />
					))}
				</ul>
			) : null}
			{recording || materials.length ? (
				<ul className="memory-materials memory-inline">
					{recording ? (
						<li>
							<button
								type="button"
								className="memory-material memory-kind-voice"
								onClick={() => actions.onSource(recording.target, recording.meetingId, recording.title)}
							>
								<i>
									<RecordingGlyph aria-hidden />
								</i>
								<span>
									<b>
										{recording.title && recording.title !== entry.title ? recording.title : t("memory.sourceMeeting")}
									</b>
								</span>{" "}
								{recording.durationMs && recording.durationMs > 0 ? (
									<time
										className="shrink-0 text-caption tabular-nums text-[var(--color-text-secondary)]"
										dateTime={`PT${recording.durationMs / 1000}S`}
									>
										{recordingDuration(recording.durationMs).replace(/^00:/, "")}
									</time>
								) : null}
							</button>
						</li>
					) : null}
					{files.map((file) => (
						<Material
							key={file.id}
							material={file}
							onPreview={actions.onPreview}
							persistent={entry.visibility !== "secret"}
						/>
					))}
					{remaining ? (
						<li>
							<button type="button" className="memory-citation" onClick={() => actions.onToggle(entry.id)}>
								{t("memory.moreFiles", { count: remaining })}
							</button>
						</li>
					) : null}
				</ul>
			) : null}
		</>
	);
}
