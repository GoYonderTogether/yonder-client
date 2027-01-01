import { IconButton } from "@yonder/ui-components";
import { GesturePanel, SidePageActions, useShellChrome } from "@yonder/ui-shell";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { type KeyboardEvent, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { canShareNatively, shareNatively } from "../lib/external-share.ts";
import { savePreviewImage, supportsImagePreviewDownload } from "../lib/image-preview-download.ts";
import { downloadKey, rememberCopy } from "./download-copy.ts";
import { type PreviewFile, previewKind } from "./file-kind.ts";
import { ImagePreview } from "./image-preview.tsx";
import { ImagePreviewDownload } from "./image-preview-download.tsx";
import { MediaPreview } from "./media-preview.tsx";
import { PhotoViewer } from "./photo-viewer.tsx";
import { PreviewBoundary } from "./preview-boundary.tsx";
import { usePreviewTranslation } from "./preview-i18n.ts";
import { TextPreview } from "./text-preview.tsx";
import { useAttachmentRevoked } from "./use-media-blob.ts";
import { usePreviewHistory } from "./use-preview-history.ts";
import "./preview.css";

import type { ReadingPosition } from "./attachment-reading-position.ts";

const PdfPreview = lazy(() => import("./pdf-preview.tsx"));
const StructuredPreview = lazy(() =>
	import("./structured-preview.tsx").then(({ StructuredPreview }) => ({ default: StructuredPreview })),
);
const DocxPreview = lazy(() => import("./docx-preview.tsx"));

export type { PreviewFile } from "./file-kind.ts";

function triggerBrowserDownload(file: PreviewFile) {
	const address = URL.createObjectURL(file.blob);
	const link = document.createElement("a");
	link.href = address;
	link.download = file.name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(address), 30_000);
}

export function downloadAttachment(file: PreviewFile) {
	if (supportsImagePreviewDownload()) {
		void savePreviewImage(file.name, file.blob).then(
			(copy) => {
				if (file.id) rememberCopy(downloadKey(file.id), copy);
			},
			() => triggerBrowserDownload(file),
		);
		return;
	}
	if (
		typeof navigator !== "undefined" &&
		typeof File !== "undefined" &&
		/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) &&
		typeof navigator.canShare === "function" &&
		canShareNatively()
	) {
		const shareFile = new File([file.blob], file.name, {
			type: file.mimeType || file.blob.type || "application/octet-stream",
		});
		if (navigator.canShare({ files: [shareFile] })) {
			void shareNatively({ files: [shareFile] }).catch(() => triggerBrowserDownload(file));
			return;
		}
	}
	triggerBrowserDownload(file);
}

export type ImageNavigation = {
	galleryId: string;
	canPrevious: boolean;
	canNext: boolean;
	move: (direction: -1 | 1) => void;
};

function imageKeys(event: KeyboardEvent, navigation?: ImageNavigation) {
	if (!navigation || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
	event.preventDefault();
	event.stopPropagation();
	navigation.move(event.key === "ArrowLeft" ? -1 : 1);
}

function ImageNavigationButtons({ navigation }: { navigation: ImageNavigation }) {
	const t = usePreviewTranslation();
	return (
		<div className="flex items-center gap-[var(--spacing-1)]">
			<IconButton
				size="sm"
				aria-label={t("previousImage")}
				title={t("previousImage")}
				aria-disabled={!navigation.canPrevious}
				className="aria-disabled:opacity-40"
				onClick={() => navigation.canPrevious && navigation.move(-1)}
			>
				<ChevronLeft size={20} aria-hidden="true" />
			</IconButton>
			<IconButton
				size="sm"
				aria-label={t("nextImage")}
				title={t("nextImage")}
				aria-disabled={!navigation.canNext}
				className="aria-disabled:opacity-40"
				onClick={() => navigation.canNext && navigation.move(1)}
			>
				<ChevronRight size={20} aria-hidden="true" />
			</IconButton>
		</div>
	);
}

export function DownloadAttachment({ file, compact = false }: { file: PreviewFile; compact?: boolean }) {
	const t = usePreviewTranslation();
	return (
		<IconButton
			size={compact ? "sm" : "md"}
			onClick={() => downloadAttachment(file)}
			aria-label={t("download")}
			title={t("download")}
		>
			<Download size={20} aria-hidden="true" />
		</IconButton>
	);
}

/** The same authorized bytes can be opened in a detail tab or a draft's temporary overlay. */
export function AttachmentReader({
	file,
	onClose,
	display = "pane",
	imageNavigation,
	readingPosition,
	pending,
}: {
	file: Omit<PreviewFile, "blob"> & { blob?: Blob | undefined };
	onClose?: (() => void) | undefined;
	display?: "pane" | "overlay";
	imageNavigation?: ImageNavigation | undefined;
	readingPosition?: ReadingPosition | undefined;
	pending?: ReactNode;
}) {
	const t = usePreviewTranslation();
	const { desktop } = useShellChrome();
	const kind = previewKind(file);
	const [origin, expand] = useState<HTMLElement>();
	const ready = file.blob ? { ...file, blob: file.blob } : undefined;
	const revoked = useAttachmentRevoked(file.id);
	if (revoked)
		return (
			<p role="status" className="attachment-reader-notice">
				{t("failed")}
			</p>
		);
	let viewer: ReactNode;
	if (!ready) viewer = pending;
	else if (ready.blob.size === 0)
		viewer = (
			<p role="status" className="attachment-reader-notice">
				{t("empty")}
			</p>
		);
	else if (kind === "spreadsheet" || kind === "archive") viewer = <StructuredPreview file={ready} kind={kind} />;
	else if (kind === "image")
		viewer = (
			<ImagePreview
				key={file.id ?? file.name}
				file={ready}
				onClose={onClose}
				onSwipe={imageNavigation?.move}
				onExpand={display === "pane" ? expand : undefined}
				onReady={(image) => {
					if (origin && !origin.isConnected) expand(image);
				}}
				canRotate
			/>
		);
	else if (kind === "pdf")
		viewer = <PdfPreview key={file.id ?? file.name} file={ready} readingPosition={readingPosition} />;
	else if (kind === "docx") viewer = <DocxPreview file={ready} />;
	else if (kind === "text" || kind === "markdown" || kind === "doc") viewer = <TextPreview file={ready} kind={kind} />;
	else if (kind === "audio" || kind === "video")
		viewer = <MediaPreview key={kind} file={ready} kind={kind} pauseWhenHidden={display === "pane"} />;
	else viewer = <p className="attachment-reader-notice">{t("unsupported")}</p>;
	const reader = (
		<PreviewBoundary
			fallback={
				<p role="status" className="attachment-reader-notice">
					{t("failed")}
				</p>
			}
		>
			<Suspense
				fallback={
					<p role="status" className="attachment-reader-notice">
						{t("loading")}
					</p>
				}
			>
				{viewer}
			</Suspense>
		</PreviewBoundary>
	);
	if (display === "overlay") return reader;
	return (
		<section
			aria-label={t("preview", { name: file.name })}
			className="attachment-reader attachment-reader-pane"
			data-attachment-pane-reader={ready ? "" : undefined}
			data-inline-actions={!desktop && !imageNavigation ? "file" : undefined}
			onKeyDown={imageNavigation ? (event) => imageKeys(event, imageNavigation) : undefined}
		>
			<SidePageActions placement="title">
				<div
					className={
						desktop || imageNavigation ? "attachment-reader-gallery-actions" : "attachment-reader-inline-actions"
					}
				>
					{imageNavigation ? <ImageNavigationButtons navigation={imageNavigation} /> : null}
					{ready ? (
						<div className="ms-auto">
							{kind === "image" && file.id && desktop && supportsImagePreviewDownload() ? (
								<ImagePreviewDownload key={file.id} file={{ ...ready, id: file.id }} />
							) : (
								<DownloadAttachment file={ready} compact />
							)}
						</div>
					) : null}
				</div>
			</SidePageActions>
			{reader}
			{origin && kind === "image" && file.blob?.size !== 0 ? (
				<PhotoViewer
					origin={origin}
					pending={pending}
					file={ready}
					alt={file.name}
					onSwipe={imageNavigation?.move}
					canPrevious={imageNavigation?.canPrevious}
					canNext={imageNavigation?.canNext}
					onClose={() => expand(undefined)}
				/>
			) : null}
		</section>
	);
}

export function AttachmentPreview({
	file,
	thumbnail,
	pending,
	actions,
	onClose,
	imageNavigation,
}: {
	file: Omit<PreviewFile, "blob"> & { blob?: Blob | undefined };
	thumbnail?: Blob | undefined;
	pending?: ReactNode;
	actions?: ReactNode;
	onClose: () => void;
	imageNavigation?: ImageNavigation | undefined;
}) {
	const t = usePreviewTranslation();
	const { desktop } = useShellChrome();
	const kind = previewKind(file);
	const image = kind === "image" && file.blob?.size !== 0;
	const ready = file.blob ? { ...file, blob: file.blob } : undefined;
	usePreviewHistory(onClose, !image);
	const revoked = useAttachmentRevoked(file.id);
	useEffect(() => {
		if (revoked) onClose();
	}, [revoked, onClose]);
	if (revoked) return null;
	if (image)
		return (
			<PhotoViewer
				file={ready ?? (thumbnail ? { ...file, blob: thumbnail } : undefined)}
				pending={pending}
				alt={file.name}
				origin={file.origin}
				onClose={onClose}
				onSwipe={imageNavigation?.move}
				canPrevious={imageNavigation?.canPrevious}
				canNext={imageNavigation?.canNext}
				actions={
					<>
						{actions}
						{ready &&
							(file.id && desktop && supportsImagePreviewDownload() ? (
								<ImagePreviewDownload key={file.id} file={{ ...ready, id: file.id }} />
							) : (
								<DownloadAttachment file={ready} />
							))}
						{!ready && thumbnail ? pending : null}
					</>
				}
			/>
		);
	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: Delegate the gallery shortcuts from inside the dialog.
		<div
			className={kind === "video" ? "attachment-preview-layer video-viewer" : "attachment-preview-layer"}
			onClick={
				kind === "video"
					? (event) => {
							if (event.target instanceof Element && !event.target.closest("video, button, a, [role=status]"))
								onClose();
						}
					: undefined
			}
			onKeyDown={imageNavigation ? (event) => imageKeys(event, imageNavigation) : undefined}
		>
			<GesturePanel
				open
				initial={false}
				layerKey="attachment-preview"
				modal
				priority={40}
				label={t("preview", { name: file.name })}
				onBack={onClose}
				className="attachment-reader"
			>
				<header className="attachment-reader-header">
					<h2 title={file.name}>{file.name}</h2>
					{actions}
					{imageNavigation ? <ImageNavigationButtons navigation={imageNavigation} /> : null}
					{ready && <DownloadAttachment file={ready} />}
					<button type="button" onClick={onClose} aria-label={t("close")} title={t("close")}>
						<X size={22} aria-hidden="true" />
					</button>
				</header>
				<AttachmentReader
					file={file}
					pending={pending}
					onClose={onClose}
					display="overlay"
					imageNavigation={imageNavigation}
				/>
			</GesturePanel>
		</div>,
		document.body,
	);
}
