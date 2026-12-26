import { fileType } from "@yonder/chat-model";
import type { Attachment } from "@yonder/protocol";
import { FileTypeIcon } from "@yonder/ui-components";
import { Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useVideoPoster } from "../lib/use-video-poster.ts";
import { useAttachmentBlob } from "../preview/use-attachment-blob.ts";

const label = { pdf: "PDF", word: "Word", slides: "PPT" } as const;

export function attachmentSearchDetail(file: Attachment) {
	const type = fileType(file.name, file.mimeType);
	const format =
		type === "pdf" ||
		(type === "word" && !/\.(odt|pages|rtf)$/i.test(file.name)) ||
		(type === "slides" && !/\.(odp|key)$/i.test(file.name))
			? label[type]
			: (/\.([a-z\d]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase() ?? file.mimeType);
	return [format, `${Math.ceil(file.size / 1024)} KB`].filter(Boolean).join(" · ");
}

export function AttachmentSearchIcon({ file }: { file: Attachment }) {
	const type = fileType(file.name, file.mimeType);
	const raster = type === "image" && file.mimeType.startsWith("image/") && file.mimeType !== "image/svg+xml";
	return (
		<span className="grid size-[var(--control-md)] shrink-0 place-items-center overflow-hidden rounded-[var(--radius-control-sm)] bg-[var(--color-bg-hover)]">
			{raster || type === "video" ? (
				<CachedThumbnail file={file} video={type === "video"} />
			) : (
				<FileTypeIcon file={file} size={20} />
			)}
		</span>
	);
}

function CachedThumbnail({ file, video }: { file: Attachment; video: boolean }) {
	const root = useRef<HTMLSpanElement>(null);
	const { blob, loadCached } = useAttachmentBlob(file, video ? "original" : "thumb");
	const poster = useVideoPoster(video ? blob : undefined);
	const [display, setDisplay] = useState<Blob>();
	const [failedUrl, setFailedUrl] = useState("");
	const url = useObjectUrl(video ? poster : display);
	useEffect(() => {
		if (!root.current || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			// Search only reuses the same account's cache; it never downloads originals for a thumbnail.
			void loadCached();
		});
		observer.observe(root.current);
		return () => observer.disconnect();
	}, [loadCached]);
	useEffect(() => {
		setDisplay(undefined);
		if (video || !blob) return;
		let current = true;
		void ensureDisplayBlob(blob, file.name)
			.then((result) => {
				if (current) setDisplay(result);
			})
			.catch(() => {});
		return () => {
			current = false;
		};
	}, [blob, file.name, video]);
	return (
		<span ref={root} className="relative grid size-full place-items-center">
			{url && url !== failedUrl ? (
				<>
					<img className="size-full object-cover" src={url} alt="" onError={() => setFailedUrl(url)} />
					{video ? (
						<span className="absolute bottom-0 end-0 grid size-[var(--spacing-4)] place-items-center rounded-full bg-[var(--color-bg-surface)] text-[var(--color-text-primary)]">
							<Video size={10} aria-hidden />
						</span>
					) : null}
				</>
			) : (
				<FileTypeIcon file={file} size={20} />
			)}
		</span>
	);
}
