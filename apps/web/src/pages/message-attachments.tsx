import { AttachmentTile, MessageAttachmentsFrame } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import { CircleAlert, LoaderCircle, Play, RotateCcw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileTypeIcon } from "../lib/file-type-icon.tsx";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useVideoPoster } from "../lib/use-video-poster.ts";
import { useOpenAttachmentDetail } from "../preview/attachment-detail.tsx";
import { AttachmentPreview, downloadAttachment, type ImageNavigation } from "../preview/attachment-preview.tsx";
import { type PreviewFile, previewKind } from "../preview/file-kind.ts";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import { useAttachmentBlob } from "../preview/use-attachment-blob.ts";
import { MessageActionIcon } from "./message-action-icon.tsx";
import "./message-attachments.css";

export type AttachmentDownloadItem = {
	id: "download";
	label: string;
	icon: React.ReactNode;
	run: () => Promise<void>;
};

const downloadItems = new WeakMap<Element, AttachmentDownloadItem>();

export function getAttachmentDownloadItem(target: EventTarget | null): AttachmentDownloadItem | undefined {
	const tile = target instanceof Element ? target.closest("[data-attachment-id]") : null;
	return tile ? downloadItems.get(tile) : undefined;
}

type LoadAttachment = ReturnType<typeof useAttachmentBlob>["load"];

function MessageAttachment({
	attachment,
	hidden = false,
	pending = false,
	loaders,
	onOpen,
}: {
	attachment: Attachment;
	hidden?: boolean;
	pending?: boolean;
	loaders: Map<string, LoadAttachment>;
	onOpen: (attachment: Attachment) => void;
}) {
	const { t } = useTranslation();
	const labels = usePreviewTranslation();
	const original = useAttachmentBlob(attachment);
	const thumbnail = useAttachmentBlob(attachment, "thumb");
	const { load } = original;
	const downloadLabel = t("landingPage.nav.download");
	const card = useRef<HTMLDivElement>(null);
	const [visible, setVisible] = useState(false);
	const [display, setDisplay] = useState<Blob>();
	const kind = previewKind(attachment);
	const inlineImage =
		kind === "image" && attachment.mimeType.startsWith("image/") && attachment.mimeType !== "image/svg+xml";
	const visual = inlineImage ? thumbnail : original;
	const poster = useVideoPoster(kind === "video" ? original.blob : undefined);
	const url = useObjectUrl(kind === "video" ? poster : display);
	const media = !visual.error && ((inlineImage && (!original.error || !!url)) || (kind === "video" && !!url));

	useLayoutEffect(() => {
		const tile = card.current;
		if (!tile) return;
		loaders.set(attachment.id, load);
		downloadItems.set(tile, {
			id: "download",
			label: downloadLabel,
			icon: <MessageActionIcon name="download" />,
			run: async () => {
				const blob = await load();
				if (blob) downloadAttachment({ ...attachment, blob });
			},
		});
		return () => {
			loaders.delete(attachment.id);
			downloadItems.delete(tile);
		};
	}, [attachment, downloadLabel, load, loaders]);
	useEffect(() => {
		if (hidden) return setVisible(false);
		if (typeof IntersectionObserver === "undefined") return setVisible(true);
		const observer = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)));
		if (card.current) observer.observe(card.current);
		return () => observer.disconnect();
	}, [hidden]);
	useEffect(() => {
		if (hidden || !visible) return;
		if (inlineImage) void thumbnail.load();
		// The sending flow may already have cached an original. Peeking never fetches or parses it.
		else void original.loadCached();
	}, [hidden, visible, inlineImage, thumbnail.load, original.loadCached]);
	useEffect(() => {
		let active = true;
		setDisplay(undefined);
		if (thumbnail.blob && inlineImage)
			void ensureDisplayBlob(thumbnail.blob, attachment.name)
				.then((blob) => {
					if (active) setDisplay(blob);
				})
				.catch(() => {});
		return () => {
			active = false;
		};
	}, [thumbnail.blob, inlineImage, attachment.name]);
	return (
		<AttachmentTile as="div" elementRef={card} id={attachment.id}>
			<button
				type="button"
				className={`message-attachment-open ${media ? "message-attachment-media" : "message-attachment-file"}${pending ? " message-attachment-pending" : ""}`}
				aria-busy={pending || undefined}
				onClick={() => onOpen(attachment)}
				aria-label={labels("open", { name: attachment.name })}
			>
				{media ? (
					<>
						{url ? (
							<img className="message-attachment-image" src={url} alt={attachment.name} />
						) : (
							<span className="message-attachment-image message-attachment-placeholder">
								<FileTypeIcon file={attachment} size={24} />
							</span>
						)}
						{kind === "video" ? (
							<span className="attachment-video-play" aria-hidden="true">
								<Play size={24} fill="currentColor" />
							</span>
						) : null}
						{!pending && visual.loading ? (
							<span className="message-attachment-overlay">
								<LoaderCircle className="animate-spin" size={20} aria-label={t("app.loading")} />
							</span>
						) : null}
					</>
				) : (
					<>
						<span className="message-attachment-caption">
							<span className="message-attachment-name" title={attachment.name}>
								{attachment.name}
							</span>
						</span>
						<span
							className="message-attachment-icon"
							data-attachment-state={
								original.loading ? "loading" : original.error ? "failed" : original.blob ? "cached" : "remote"
							}
						>
							<FileTypeIcon file={attachment} size={32} />
							{!pending && (original.loading || visual.error || original.error) ? (
								<span className="message-attachment-state-badge">
									{original.loading ? (
										<LoaderCircle size={12} className="animate-spin" aria-label={t("app.loading")} />
									) : (
										<RotateCcw size={12} aria-label={t("app.retry")} />
									)}
								</span>
							) : null}
							{kind === "video" && !original.loading ? (
								<Play size={10} className="message-attachment-icon-play" fill="currentColor" aria-hidden="true" />
							) : null}
						</span>
					</>
				)}
				{pending ? (
					<span className="message-attachment-overlay message-attachment-pending-overlay">
						<LoaderCircle className="animate-spin" size={20} aria-label={t("app.loading")} />
					</span>
				) : null}
				{visual.cacheError || original.cacheError ? (
					<span role="status" className="message-attachment-cache-error" title={t("chat.cacheFailed")}>
						<CircleAlert size={14} aria-label={t("chat.cacheFailed")} />
					</span>
				) : null}
			</button>
		</AttachmentTile>
	);
}

export function MessageAttachments({
	attachments,
	self = false,
	pending = false,
}: {
	attachments: Attachment[];
	self?: boolean;
	pending?: boolean;
}) {
	const { t } = useTranslation();
	const loaders = useRef(new Map<string, LoadAttachment>());
	const request = useRef(0);
	const openDetail = useOpenAttachmentDetail();
	const [selected, setSelected] = useState<PreviewFile>();
	const [expanded, setExpanded] = useState(false);
	const images = attachments.filter((attachment) => previewKind(attachment) === "image");
	const cover = images.length >= 3 ? images[0] : undefined;
	const index = images.findIndex((image) => image.id === selected?.id);

	function galleryAt(position: number, moveTo: (file: Attachment) => void): ImageNavigation | undefined {
		const first = images[0];
		if (!first || position < 0 || images.length < 2) return;
		return {
			galleryId: first.id,
			canPrevious: position > 0,
			canNext: position < images.length - 1,
			move: (direction) => {
				const next = images[position + direction];
				if (next) moveTo(next);
			},
		};
	}

	async function open(attachment: Attachment, available = new Map(loaders.current)) {
		const load = available.get(attachment.id);
		if (!load) return;
		const imageIndex = images.findIndex((image) => image.id === attachment.id);
		const navigation = galleryAt(imageIndex, (next) => void open(next, available));
		if (openDetail({ ...attachment, load }, navigation)) return;
		const current = ++request.current;
		const blob = await load();
		if (blob && current === request.current) setSelected({ ...attachment, blob });
	}

	return attachments.length ? (
		<>
			<MessageAttachmentsFrame as="div" self={self}>
				{attachments.map((attachment) => {
					const foldedMember = cover && attachment !== cover && images.includes(attachment);
					const tile = (
						<MessageAttachment
							key={attachment.id}
							attachment={attachment}
							hidden={Boolean(foldedMember) && !expanded}
							pending={pending}
							loaders={loaders.current}
							onOpen={(file) => void open(file)}
						/>
					);
					if (attachment === cover) {
						return (
							<div key={attachment.id} className="message-image-stack" data-collapsed={!expanded || undefined}>
								<div className="message-image-stack-cover">{tile}</div>
								<button
									type="button"
									className="message-image-stack-toggle"
									aria-expanded={expanded}
									onClick={() => setExpanded((value) => !value)}
								>
									<span>{expanded ? t("chat.collapseImages") : t("chat.expandImages", { count: images.length })}</span>
								</button>
							</div>
						);
					}
					return foldedMember ? (
						<div key={attachment.id} className="message-image-stack-item" hidden={!expanded}>
							{tile}
						</div>
					) : (
						tile
					);
				})}
			</MessageAttachmentsFrame>
			{selected ? (
				<AttachmentPreview
					file={selected}
					imageNavigation={galleryAt(index, (next) => void open(next))}
					onClose={() => {
						request.current++;
						setSelected(undefined);
					}}
				/>
			) : null}
		</>
	) : null;
}
