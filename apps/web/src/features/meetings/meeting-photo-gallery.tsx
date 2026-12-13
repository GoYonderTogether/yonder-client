import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { PhotoViewer } from "../../preview/photo-viewer.tsx";

export function MeetingPhotoGallery({
	photos,
	initialPhotoId,
	onClose,
	origin,
}: {
	photos: readonly MeetingPhoto[];
	initialPhotoId: string;
	onClose: () => void;
	origin?: HTMLElement | null;
}) {
	const { t } = useTranslation();
	const [id, select] = useState(initialPhotoId);
	const index = Math.max(
		0,
		photos.findIndex((p) => p.id === id),
	);
	const photo = photos[index];
	const name = photo
		? t("meetingRecorder.cameraPhoto", {
				time: t("meetingRecorder.cardSeconds", { seconds: Math.floor(photo.elapsedMs / 1000) }),
			})
		: t("meetingRecorder.photosOnDevice");
	return (
		<PhotoViewer
			alt={name}
			origin={id === initialPhotoId ? origin : null}
			file={photo ? { name, id: photo.id, mimeType: photo.image.type, blob: photo.image } : undefined}
			onClose={onClose}
			canPrevious={index > 0}
			canNext={index < photos.length - 1}
			onSwipe={
				photos.length > 1
					? (direction) => {
							const next = photos[index + direction];
							if (next) select(next.id);
						}
					: undefined
			}
		/>
	);
}
