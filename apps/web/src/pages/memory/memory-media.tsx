import type { Attachment, MemoryMedia } from "@yonder/protocol";
import { cn } from "@yonder/ui-components";
import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { useVideoPoster } from "../../lib/use-video-poster.ts";
import type { PreviewFile } from "../../preview/file-kind.ts";
import { PhotoThumbnail } from "../../preview/photo-rotation.tsx";
import { useAttachmentBlob } from "../../preview/use-attachment-blob.ts";
import { memoryFormat } from "./memory-format.ts";

/** Fetches the bytes once the thumbnail comes near the screen, then hands them to the reader on tap. */
function useNearScreen<T extends Element>() {
	const ref = useRef<T>(null);
	const [near, setNear] = useState(false);
	useEffect(() => {
		const element = ref.current;
		if (!element || near) return;
		if (typeof IntersectionObserver === "undefined") return setNear(true);
		const observer = new IntersectionObserver(
			(entries) => entries.some((entry) => entry.isIntersecting) && setNear(true),
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [near]);
	return { ref, near };
}

/**
 * One photo or video frame. Decorative inside an entry's button (the entry's title names it);
 * inside an opened entry it becomes its own button that opens the reader.
 */
export function MemoryThumb({
	media,
	more = 0,
	onOpen,
	className,
	persistent = true,
}: {
	media: MemoryMedia;
	more?: number;
	onOpen?: ((file: PreviewFile) => void) | undefined;
	className?: string;
	persistent?: boolean;
}) {
	const { ref, near } = useNearScreen<HTMLSpanElement>();
	const video = media.attachment.mimeType.startsWith("video/");
	const original = useAttachmentBlob(media.attachment, "original", persistent);
	const thumbnail = useAttachmentBlob(media.attachment, "thumb", persistent);
	const poster = useVideoPoster(video ? original.blob : undefined);
	const url = useObjectUrl(video ? poster : thumbnail.blob);
	const { load: loadOriginal } = original;
	const { load } = thumbnail;
	useEffect(() => {
		if (near) void (video ? loadOriginal() : load());
	}, [near, video, loadOriginal, load]);
	const body = (
		<>
			{url ? (
				<PhotoThumbnail photoId={video ? undefined : media.attachment.id} src={url} alt="" draggable={false} />
			) : null}
			{media.durationMs != null ? (
				<span className="memory-thumb-video">
					<Play size={10} aria-hidden />
					{memoryFormat.duration(media.durationMs)}
				</span>
			) : null}
			{more > 0 ? <span className="memory-thumb-more">+{more}</span> : null}
		</>
	);
	const classes = cn(
		"memory-thumb",
		!video && url && "memory-thumb-image",
		(video ? original.error : thumbnail.error) && "memory-thumb-failed",
		className,
	);
	if (!onOpen)
		return (
			<span ref={ref} className={classes} aria-hidden>
				{body}
			</span>
		);
	return (
		<button
			type="button"
			ref={ref as React.Ref<HTMLButtonElement>}
			className={classes}
			aria-label={media.attachment.name}
			onClick={async ({ currentTarget }) => {
				const content = await original.load();
				if (content) onOpen({ ...attachmentFile(media.attachment, content), origin: currentTarget });
			}}
		>
			{body}
		</button>
	);
}

export const attachmentFile = (attachment: Attachment, blob: Blob): PreviewFile => ({
	id: attachment.id,
	name: attachment.name,
	mimeType: attachment.mimeType,
	blob,
});
