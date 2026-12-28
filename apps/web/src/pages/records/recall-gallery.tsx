import type { Attachment } from "@yonder/protocol";
import { BookOpen, ImageOff, Video } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AttachmentPreview } from "../../preview/attachment-preview.tsx";
import { useAttachmentBlob } from "../../preview/use-attachment-blob.ts";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { type OpenRecord, periodLabel, periods } from "./recall-model.ts";
import type { PersonalRecord } from "./records-api.ts";

export function recordPhotos(r: PersonalRecord) {
	return r.attachments.filter((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
}

type Shot = { record: PersonalRecord; attachment: Attachment; key: string };

function DayPreview({
	shots,
	index,
	shot,
	select,
	onOpen,
}: {
	shots: Shot[];
	index: number;
	shot: Shot;
	select: (id?: string) => void;
	onOpen: OpenRecord;
}) {
	const { t } = useTranslation();
	const { attachment, record } = shot;
	const { blob, load, error } = useAttachmentBlob(attachment, "original", false);
	const thumbnail = useAttachmentBlob(attachment, "thumb", false);
	const loadCached = thumbnail.loadCached;
	useEffect(() => {
		void loadCached();
		void load();
	}, [load, loadCached]);
	return (
		<AttachmentPreview
			file={{ ...attachment, blob }}
			thumbnail={thumbnail.blob}
			pending={
				error ? (
					<button type="button" onClick={() => void load()}>
						{t("app.retry")}
					</button>
				) : (
					t("app.loading")
				)
			}
			onClose={() => select()}
			imageNavigation={
				shots.length > 1
					? {
							galleryId: shots[0]?.attachment.id ?? attachment.id,
							canPrevious: index > 0,
							canNext: index < shots.length - 1,
							move: (delta) => {
								const next = shots[index + delta];
								if (next) select(next.key);
							},
						}
					: undefined
			}
			actions={
				<button
					type="button"
					title={t("records.detail")}
					aria-label={t("records.detail")}
					onClick={() => {
						select();
						onOpen(record);
					}}
				>
					<BookOpen size={20} />
				</button>
			}
		/>
	);
}

function DayPhotos({ records, onOpen }: { records: PersonalRecord[]; onOpen: OpenRecord }) {
	const { t } = useTranslation();
	const [selected, select] = useState<string>();
	const shots = records.flatMap((record) =>
		recordPhotos(record).map((attachment) => ({ record, attachment, key: `${record.id}:${attachment.id}` })),
	);
	const index = shots.findIndex((s) => s.key === selected);
	const shot = shots[index];
	return (
		<>
			<div>
				{shots.map(({ record, attachment, key }) => (
					<button
						type="button"
						key={key}
						title={record.title}
						aria-label={record.title || t("recall.kind.photo")}
						onClick={() => select(key)}
					>
						<MemoryThumb media={{ attachment, durationMs: null }} persistent={false} />
					</button>
				))}
			</div>
			{shot && <DayPreview shots={shots} index={index} shot={shot} select={select} onOpen={onOpen} />}
		</>
	);
}

export function RecallGallery({
	records,
	onOpen,
	groupBy = "month",
}: {
	records: PersonalRecord[];
	onOpen: OpenRecord;
	groupBy?: "day" | "month";
}) {
	const { t, i18n } = useTranslation();
	return periods(records, groupBy).map(({ start, records }) => (
		<section key={start} className="recall-gallery">
			<h2>{periodLabel(start, groupBy, i18n.language)}</h2>
			{groupBy === "day" ? (
				<DayPhotos records={records} onOpen={onOpen} />
			) : (
				<div>
					{records.map((r) => {
						const available = recordPhotos(r);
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
			)}
		</section>
	));
}
