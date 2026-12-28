import { ImageOff, Video } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { type OpenRecord, periodLabel, periods } from "./recall-model.ts";
import type { PersonalRecord } from "./records-api.ts";

export function RecallGallery({ records, onOpen }: { records: PersonalRecord[]; onOpen: OpenRecord }) {
	const { t, i18n } = useTranslation();
	return periods(records, "month").map(({ start, records }) => (
		<section key={start} className="recall-gallery">
			<h2>{periodLabel(start, "month", i18n.language)}</h2>
			<div>
				{records.map((r) => {
					const available = r.attachments.filter((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
					const first = available[0];
					const video = r.attachments.some((a) => a.mimeType.startsWith("video/"));
					return (
						<button
							type="button"
							key={r.id}
							title={r.title}
							aria-label={r.title || t("recall.kind.photo")}
							onClick={() => onOpen(r)}
						>
							{first ? (
								<MemoryThumb
									media={{ attachment: first, durationMs: null }}
									persistent={false}
									more={available.length - 1}
								/>
							) : (
								<>
									{video ? <Video size={21} /> : <ImageOff size={21} />}
									<span>{r.title || t("recall.missing")}</span>
								</>
							)}
						</button>
					);
				})}
			</div>
		</section>
	));
}
