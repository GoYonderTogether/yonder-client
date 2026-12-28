import { formatMeetingTime } from "@yonder/protocol";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { meetingPhotoId } from "../../preview/photo-rotation.tsx";
import { PhotoViewer } from "../../preview/photo-viewer.tsx";

import { RemoveButton, type RemoveMedia } from "./meeting-timeline.tsx";

export function MeetingPhotoGallery({
	photos,
	initialPhotoId,
	onRemoveMedia,
	onClose,
	origin,
}: {
	photos: readonly MeetingPhoto[];
	initialPhotoId: string;
	onRemoveMedia?: RemoveMedia | undefined;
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
				time: formatMeetingTime(photo.elapsedMs),
			})
		: t("meetingRecorder.photosOnDevice");
	return (
		<PhotoViewer
			alt={name}
			actions={
				photo && onRemoveMedia ? (
					<RemoveButton
						key={photo.id}
						kind="photo"
						id={photo.id}
						onRemove={async (kind, photoId) => {
							await onRemoveMedia(kind, photoId);
							onClose();
						}}
					/>
				) : undefined
			}
			origin={id === initialPhotoId ? origin : null}
			file={photo ? { name, id: meetingPhotoId(photo.id), mimeType: photo.image.type, blob: photo.image } : undefined}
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
