import type { Attachment } from "@yonder/protocol";
import { BookOpen, FileText, ImageOff, Video } from "lucide-react";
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

function GalleryPreview({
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
	const [selected, select] = useState<string>();
	const sections = periods(records, groupBy).map(({ start, records }) => ({
		start,
		groups: records.map((record) => ({
			record,
			images: recordPhotos(record).map((attachment) => ({ record, attachment, key: `${record.id}:${attachment.id}` })),
		})),
	}));
	const shots = sections.flatMap(({ groups }) => groups.flatMap(({ images }) => images));
	const index = shots.findIndex((s) => s.key === selected);
	const shot = shots[index];
	return (
		<>
			{sections.map(({ start, groups }) => (
				<section key={start} className="recall-gallery">
					<h2>{periodLabel(start, groupBy, i18n.language)}</h2>
					<div>
						{groups.flatMap(({ record, images }) => {
							const tiles = images.map(({ attachment, key }) => (
								<button
									type="button"
									key={key}
									title={record.title}
									aria-label={(images.length > 1 ? attachment.name : record.title) || t("recall.kind.photo")}
									onClick={() => select(key)}
								>
									<MemoryThumb media={{ attachment, durationMs: null }} persistent={false} />
								</button>
							));
							if (!images.length || (groupBy === "month" && record.attachments.length > images.length)) {
								const part = record.attachments.find((a) => !images.some((image) => image.attachment.id === a.id));
								const Icon = part?.mimeType.startsWith("video/") ? Video : part ? FileText : ImageOff;
								const title = part?.name || record.title || t("recall.missing");
								tiles.push(
									<button type="button" key={record.id} title={title} onClick={() => onOpen(record)}>
										<Icon size={21} aria-hidden />
										<span>{title}</span>
									</button>,
								);
							}
							return tiles;
						})}
					</div>
				</section>
			))}
			{shot && <GalleryPreview shots={shots} index={index} shot={shot} select={select} onOpen={onOpen} />}
		</>
	);
}
