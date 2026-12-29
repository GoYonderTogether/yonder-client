import { MessageAttachmentsFrame } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import { FileTypeIcon } from "@yonder/ui-components";
import { CircleAlert, LoaderCircle, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import type { ImageNavigation } from "../preview/attachment-preview.tsx";
import { previewKind } from "../preview/file-kind.ts";
import { PhotoThumbnail } from "../preview/photo-rotation.tsx";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import "./message-attachments.css";
export function useTileVisible(card: React.RefObject<HTMLElement | null>, hidden: boolean, once = false) {
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		if (hidden) return setVisible(false);
		if (typeof IntersectionObserver === "undefined") return setVisible(true);
		const observer = new IntersectionObserver((entries, owner) => {
			const intersects = entries.some((entry) => entry.isIntersecting);
			if (once && !intersects) return;
			if (once) owner.disconnect();
			setVisible(intersects);
		});
		if (card.current) observer.observe(card.current);
		return () => observer.disconnect();
	}, [card, hidden, once]);
	return visible;
}
export function useDisplayImage(blob: Blob | undefined, name: string) {
	const [display, setDisplay] = useState<Blob>();
	useEffect(() => {
		let active = true;
		setDisplay(undefined);
		if (blob)
			void ensureDisplayBlob(blob, name)
				.then((blob) => {
					if (active) setDisplay(blob);
				})
				.catch(() => {});
		return () => {
			active = false;
		};
	}, [blob, name]);
	return display;
}

type TileStatus = { loading?: boolean; error?: boolean; cacheError?: boolean; blob?: Blob | undefined };
export function AttachmentButton({
	attachment,
	media,
	url,
	visual = {},
	original = {},
	pending,
	onOpen,
	disabled,
	expanded,
	showPlay,
	detail,
}: {
	attachment: Pick<Attachment, "name" | "mimeType"> & { id?: string };
	media: boolean;
	url?: string;
	original?: TileStatus;
	visual?: TileStatus;
	pending: boolean;
	onOpen: () => void;
	disabled?: boolean;
	expanded?: boolean | undefined;
	showPlay?: boolean;
	detail?: string | undefined;
}) {
	const { t } = useTranslation();
	const labels = usePreviewTranslation();
	const kind = previewKind(attachment);
	return (
		<button
			type="button"
			className={`message-attachment-open ${media ? "message-attachment-media" : "message-attachment-file"}${pending ? " message-attachment-pending" : ""}`}
			aria-busy={pending || undefined}
			aria-expanded={expanded}
			onClick={onOpen}
			disabled={disabled}
			aria-label={labels("open", { name: attachment.name })}
		>
			{media ? (
				<>
					{url ? (
						<PhotoThumbnail
							photoId={kind === "image" ? attachment.id : undefined}
							className="message-attachment-image"
							src={url}
							alt={attachment.name}
						/>
					) : (
						<span className="message-attachment-image message-attachment-placeholder">
							<FileTypeIcon file={attachment} size={24} />
						</span>
					)}
					{kind === "video" && url ? (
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
					{showPlay && <Play size={18} fill="currentColor" aria-hidden="true" />}
					<span className="message-attachment-caption">
						<span className="message-attachment-name" title={attachment.name}>
							{attachment.name}
						</span>
						{detail && <small>{detail}</small>}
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
	);
}

export function galleryAt<T extends { id: string }>(
	images: T[],
	position: number,
	moveTo: (file: T) => void,
): ImageNavigation | undefined {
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

export function AttachmentLayout<T extends { id: string }>({
	attachments,
	images,
	self,
	render,
}: {
	attachments: T[];
	images: T[];
	self: boolean;
	render: (attachment: T, hidden: boolean) => React.ReactElement;
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(false);
	const cover = images.length >= 3 ? images[0] : undefined;
	return (
		<MessageAttachmentsFrame as="div" self={self}>
			{attachments.map((attachment) => {
				const foldedMember = cover && attachment !== cover && images.includes(attachment);
				const tile = render(attachment, Boolean(foldedMember) && !expanded);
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
	);
}
