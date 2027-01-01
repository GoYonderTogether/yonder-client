import { AttachmentTile } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { splitLocalCopyLinks } from "../app/local-chat-copy.ts";
import { supportsImagePreviewDownload } from "../lib/image-preview-download.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useVideoPoster } from "../lib/use-video-poster.ts";
import { useOpenAttachmentDetail } from "../preview/attachment-detail.tsx";
import { AttachmentPreview, DownloadAttachment, downloadAttachment } from "../preview/attachment-preview.tsx";
import { type PreviewFile, previewKind } from "../preview/file-kind.ts";
import { MediaPreview } from "../preview/media-preview.tsx";
import { usePreviewTranslation } from "../preview/preview-i18n.ts";
import { useAttachmentBlob } from "../preview/use-attachment-blob.ts";
import { useAttachmentRevoked } from "../preview/use-media-blob.ts";
import { AttachmentFolder } from "./attachment-folder.tsx";
import { useAttachmentTransfer } from "./attachment-transfer.ts";
import { LocalMessageAttachments } from "./local-message-attachments.tsx";
import { MessageActionIcon } from "./message-action-icon.tsx";
import {
	AttachmentButton,
	AttachmentLayout,
	galleryAt,
	useDisplayImage,
	useTileVisible,
} from "./message-attachment-layout.tsx";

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

type Tile = { load: LoadAttachment; element: HTMLElement; thumbnail: Blob | undefined };
type Selection = Omit<PreviewFile, "blob"> & {
	id: string;
	blob?: Blob;
	thumbnail?: Blob | undefined;
	failed?: boolean;
};

// Only the expanded inline card registers a closer, including across message rows.
let collapseInline: (() => void) | undefined;

function InlineFile({ file, onClose, pending }: { file: Selection; onClose: () => void; pending: React.ReactNode }) {
	const labels = usePreviewTranslation();
	const revoked = useAttachmentRevoked(file.id);
	useLayoutEffect(() => {
		collapseInline = onClose;
		return () => {
			if (collapseInline === onClose) collapseInline = undefined;
		};
	}, [onClose]);
	useEffect(() => {
		if (revoked) onClose();
	}, [revoked, onClose]);
	if (revoked) return null;
	if (!file.blob) return pending;
	const ready = { ...file, blob: file.blob };
	return (
		<div className="message-inline-file">
			{previewKind(file) === "audio" ? <MediaPreview file={ready} kind="audio" /> : <p>{labels("unsupported")}</p>}
			<DownloadAttachment file={ready} compact />
		</div>
	);
}

function MessageAttachment({
	attachment,
	detail,
	hidden = false,
	pending = false,
	loaders,
	inline,
	onOpen,
}: {
	attachment: Attachment;
	detail?: string | undefined;
	hidden?: boolean;
	pending?: boolean;
	loaders: Map<string, Tile>;
	inline?: React.ReactNode;
	onOpen: (attachment: Attachment) => void;
}) {
	const { t } = useTranslation();
	const original = useAttachmentBlob(attachment);
	const thumbnail = useAttachmentBlob(attachment, "thumb");
	const { load } = original;
	const labels = usePreviewTranslation();
	const transfer = useAttachmentTransfer(attachment, original);
	const [missing, setMissing] = useState(false);
	const desktop = supportsImagePreviewDownload();
	const expired = !!(attachment.expiredAt || thumbnail.expired || original.expired);
	const status =
		transfer.progress !== undefined
			? labels("downloading") + (transfer.progress ? ` · ${transfer.progress}%` : "")
			: desktop && expired
				? labels("fileExpired")
				: missing
					? labels("missingCopy")
					: detail;
	const downloadLabel = t("landingPage.nav.download");
	const card = useRef<HTMLDivElement>(null);
	const visible = useTileVisible(card, hidden);

	const kind = previewKind(attachment);
	const inlineImage =
		kind === "image" && attachment.mimeType.startsWith("image/") && attachment.mimeType !== "image/svg+xml";
	const display = useDisplayImage(inlineImage ? thumbnail.blob : undefined, attachment.name);
	const visual = inlineImage ? thumbnail : original;
	const poster = useVideoPoster(kind === "video" ? original.blob : undefined);
	const url = useObjectUrl(kind === "video" ? poster : display);
	const media = !visual.error && ((inlineImage && (!original.error || !!url)) || (kind === "video" && !!url));

	useLayoutEffect(() => {
		const tile = card.current;
		if (!tile) return;
		loaders.set(attachment.id, { load, element: tile, thumbnail: display });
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
	}, [attachment, downloadLabel, load, loaders, display]);
	useEffect(() => {
		if (hidden || !visible) return;
		if (inlineImage) void thumbnail.load();
		// The sending flow may already have cached an original. Peeking never fetches or parses it.
		else void original.loadCached();
	}, [hidden, visible, inlineImage, thumbnail.load, original.loadCached]);
	return (
		<AttachmentTile as="div" elementRef={card} id={attachment.id}>
			<AttachmentButton
				detail={status}
				attachment={attachment}
				media={media}
				url={url}
				visual={visual}
				original={transfer.progress === undefined ? original : { ...original, loading: false }}
				pending={pending}
				onOpen={() => onOpen(attachment)}
				expanded={kind === "audio" || kind === "unsupported" ? Boolean(inline) : undefined}
			/>
			{expired && (!desktop || media) && (
				<p className="text-caption text-[var(--color-text-secondary)]">{t("me.quota.membership.cloudExpired")}</p>
			)}
			{inline}
			{!pending && !hidden && desktop && (
				<AttachmentFolder
					card={card}
					target={attachment}
					owner={original.owner}
					transfer={transfer}
					expired={expired}
					onMissing={setMissing}
				/>
			)}
		</AttachmentTile>
	);
}

/** Leave the canonical body intact for quoting, forwarding and retry. */
export function localMessageFiles(message: CachedMessage, personId: string | undefined) {
	if (
		message.senderKind !== "person" ||
		!personId ||
		message.senderId !== personId ||
		message.questionCard ||
		message.options?.length ||
		!message.body
	)
		return;
	return splitLocalCopyLinks(message.body);
}

type MessageAttachmentsProps = {
	local?: ReturnType<typeof localMessageFiles>;
	/** Record grids own their layout but retain full gallery navigation. */
	stackImages?: boolean;
	imageLimit?: number | undefined;
	describeFile?: ((file: Attachment) => string) | undefined;
	attachments: Attachment[];
	self?: boolean;
	pending?: boolean;
};

export function MessageAttachments({ local, ...props }: MessageAttachmentsProps) {
	return (
		<>
			{local && <LocalMessageAttachments files={local.files} pending={Boolean(props.pending)} />}
			{props.attachments.length > 0 && <UploadedAttachments {...props} />}
		</>
	);
}

function UploadedAttachments({
	attachments,
	self = false,
	pending = false,
	stackImages = true,
	imageLimit,
	describeFile,
}: MessageAttachmentsProps) {
	const { t } = useTranslation();
	const labels = usePreviewTranslation();
	const loaders = useRef(new Map<string, Tile>());
	const openDetail = useOpenAttachmentDetail();
	const [selection, setSelected] = useState<Selection>();
	const selected = attachments.some((item) => item.id === selection?.id) ? selection : undefined;
	const kind = selected && previewKind(selected);
	const inline = kind === "audio" || kind === "unsupported";
	useLayoutEffect(() => {
		if (selection && !selected) setSelected(undefined);
	}, [selection, selected]);
	const images = attachments.filter((attachment) => previewKind(attachment) === "image");

	const index = images.findIndex((image) => image.id === selected?.id);

	function close() {
		setSelected(undefined);
	}

	function open(attachment: Attachment, retry = false) {
		collapseInline?.();
		if (!retry && inline && selected?.id === attachment.id) return;
		const tile = loaders.current.get(attachment.id);
		if (!tile) return;
		const kind = previewKind(attachment);
		if (kind !== "audio" && kind !== "unsupported" && openDetail({ ...attachment, load: tile.load })) return;
		const origin = !tile.element.closest("[hidden]") && tile.element.querySelector("img.message-attachment-image");
		const next: Selection = {
			...attachment,
			...(origin instanceof HTMLElement ? { origin } : {}),
			thumbnail: tile.thumbnail,
		};
		setSelected(next);
		// A close, swipe, retry or revoked attachment invalidates this exact selection.
		void tile.load().then((blob) => {
			setSelected((current) => (current === next ? (blob ? { ...next, blob } : { ...next, failed: true }) : current));
		});
	}

	const notice =
		selected &&
		!selected.blob &&
		(selected.failed ? (
			<button
				type="button"
				onClick={() => {
					const item = attachments.find((item) => item.id === selected.id);
					if (item) open(item, true);
				}}
			>
				{t("app.retry")}
			</button>
		) : !selected.thumbnail ? (
			<p role="status" className="attachment-reader-notice">
				{labels("loading")}
			</p>
		) : null);

	return (
		<>
			<AttachmentLayout
				attachments={attachments}
				images={stackImages ? images : []}
				self={self}
				render={(attachment, hidden) => {
					// Keep loaders mounted for full-screen navigation beyond the visible grid.
					const outside = imageLimit !== undefined && images.indexOf(attachment) >= imageLimit;
					const tile = (
						<MessageAttachment
							detail={describeFile?.(attachment)}
							key={attachment.id}
							attachment={attachment}
							hidden={hidden || outside}
							pending={pending}
							loaders={loaders.current}
							onOpen={open}
							inline={
								inline && selected?.id === attachment.id ? (
									<InlineFile file={selected} onClose={close} pending={notice} />
								) : null
							}
						/>
					);
					return outside ? (
						<div key={attachment.id} hidden>
							{tile}
						</div>
					) : (
						tile
					);
				}}
			/>
			{selected && !inline ? (
				<AttachmentPreview
					file={selected}
					thumbnail={selected.thumbnail}
					pending={notice}
					actions={
						imageLimit !== undefined && images.length > 1 ? (
							<span className="whitespace-nowrap tabular-nums">
								{index + 1} / {images.length}
							</span>
						) : null
					}
					imageNavigation={galleryAt(images, index, (next) => void open(next))}
					onClose={close}
				/>
			) : null}
		</>
	);
}
