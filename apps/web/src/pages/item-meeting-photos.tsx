import type { MeetingPhoto } from "@yonder/protocol";
import { useApi } from "@yonder/ui-data";
import { Image } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { recordingDuration } from "../features/meetings/index.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { meetingPhotoId, PhotoThumbnail } from "../preview/photo-rotation.tsx";
import { PhotoViewer } from "../preview/photo-viewer.tsx";
import { useMediaBlob } from "../preview/use-media-blob.ts";

function useArchivePhoto(meetingId: string, photoId: string, variant: "thumb" | "original") {
	const api = useApi();
	return useMediaBlob(
		useMemo(
			() => ({
				resource: { meetingId, photoId },
				variant,
				kind: "image",
				sign: () => api.meetingPhotoDownload(meetingId, photoId, variant),
				local: () => api.meetingPhoto(meetingId, photoId),
			}),
			[api, meetingId, photoId, variant],
		),
	);
}

function FullPhoto({
	meetingId,
	photoId,
	name,
	origin,
	preview,
	close,
}: {
	meetingId: string;
	photoId: string;
	name: string;
	origin: HTMLElement;
	preview: Blob;
	close: () => void;
}) {
	const { blob, load } = useArchivePhoto(meetingId, photoId, "original");
	useEffect(() => {
		void load();
	}, [load]);
	const image = blob ?? preview;
	return (
		<PhotoViewer
			file={{ name, id: meetingPhotoId(photoId), mimeType: image.type, blob: image }}
			alt={name}
			origin={origin}
			onClose={close}
		/>
	);
}

export function MeetingArchiveImage({
	meetingId,
	photo,
	thumb = false,
	lazy = false,
	original = false,
	zoomable = false,
}: {
	meetingId: string;
	photo: MeetingPhoto;
	thumb?: boolean;
	lazy?: boolean;
	original?: boolean;
	zoomable?: boolean;
}) {
	const { t } = useTranslation();
	const photoId = photo.clientPhotoId;
	const { blob, error, load } = useArchivePhoto(meetingId, photoId, original ? "original" : "thumb");
	const [origin, open] = useState<HTMLElement>();
	const url = useObjectUrl(blob);
	const placeholder = useRef<HTMLSpanElement>(null);
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		if (!lazy || visible || !placeholder.current) return;
		if (typeof IntersectionObserver !== "function") {
			setVisible(true);
			return;
		}
		const observer = new IntersectionObserver((entries) => {
			if (entries.some(({ isIntersecting }) => isIntersecting)) setVisible(true);
		});
		observer.observe(placeholder.current);
		return () => observer.disconnect();
	}, [lazy, visible]);
	useEffect(() => {
		if (!lazy || visible) void load();
	}, [load, lazy, visible]);
	if (!url && thumb)
		return (
			<span ref={placeholder}>
				<Image size={18} aria-hidden="true" className="text-[var(--color-accent-text)]" />
			</span>
		);
	if (!url)
		return (
			<span ref={placeholder} role={error ? "alert" : "status"} className="text-caption">
				{t(error ? "meetingRecorder.archivePhotoFailed" : "app.loading")}
			</span>
		);
	const name = t("meetingRecorder.archivePhoto", { time: recordingDuration(photo.elapsedMs) });
	const tile = (
		<PhotoThumbnail
			photoId={meetingPhotoId(photoId)}
			src={url}
			alt={thumb ? "" : name}
			className={
				thumb
					? "size-full object-cover"
					: "max-h-[calc(var(--control-lg)*6)] w-full rounded-[var(--radius-control)] object-contain"
			}
		/>
	);
	if (!zoomable || !blob) return tile;
	return (
		<>
			<button type="button" className="block w-full cursor-zoom-in" onClick={(event) => open(event.currentTarget)}>
				{tile}
			</button>
			{origin ? (
				<FullPhoto
					meetingId={meetingId}
					photoId={photoId}
					name={name}
					origin={origin}
					preview={blob}
					close={() => open(undefined)}
				/>
			) : null}
		</>
	);
}
