import type { MemoryEntry } from "@yonder/protocol";
import { RecordingGlyph } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import type { EntryActions } from "../memory-actions.ts";
import { Material } from "../memory-material.tsx";

/** The feed only shows the first directly openable item. All others remain in the detail. */
export function TimelineInline({ entry, actions }: { entry: MemoryEntry; actions: EntryActions }) {
	const { t } = useTranslation();
	const recording = entry.sources.find((source) => source.kind === "meeting" && source.meetingId);
	const file = entry.materials.find((material) => material.attachment || material.url?.startsWith("https://"));
	if (!recording && !file) return null;
	return (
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
							<b>{recording.title && recording.title !== entry.title ? recording.title : t("memory.sourceMeeting")}</b>
						</span>
					</button>
				</li>
			) : file ? (
				<Material material={file} onPreview={actions.onPreview} persistent={entry.visibility !== "secret"} />
			) : null}
		</ul>
	);
}
