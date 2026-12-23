import { UploadTile } from "@yonder/chat-presentation";
import { LoaderCircle, Play, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileTypeIcon } from "../lib/file-type-icon.tsx";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import { isImageFile } from "../lib/prepare-image.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useVideoPoster } from "../lib/use-video-poster.ts";
import { AttachmentPreview } from "../preview/attachment-preview.tsx";
import { createDocumentThumbnail } from "../preview/document-thumbnail.ts";
import { previewKind } from "../preview/file-kind.ts";
import { type DraftFile, selectedDraftFile } from "./use-chat-draft.ts";

function DraftFileTile({
	file,
	disabled,
	sending,
	onRemove,
	onPreview,
}: {
	file: DraftFile;
	disabled: boolean;
	sending: boolean;
	onRemove: (() => void) | undefined;
	onPreview: () => void;
}) {
	const { t } = useTranslation();
	const selected = selectedDraftFile(file);
	const thumbnail = file.optimized ?? selected;
	const image = isImageFile(file.name, file.mimeType);
	const editable = Boolean(onRemove);
	const busy = sending || (editable && (file.status === "preparing" || file.status === "uploading"));
	const [display, setDisplay] = useState<Blob>();
	const [text, setText] = useState("");
	const kind = previewKind(file);
	const video = kind === "video";
	const poster = useVideoPoster(video ? selected.blob : undefined);
	const url = useObjectUrl(video ? poster : display);
	useEffect(() => {
		let active = true;
		const controller = new AbortController();
		setDisplay(undefined);
		setText("");
		if (image && (!editable || file.imagePrepared) && !file.imageError)
			void ensureDisplayBlob(thumbnail.blob, thumbnail.name)
				.then((blob) => {
					if (active) setDisplay(blob);
				})
				.catch(() => {});
		else if (!video)
			void createDocumentThumbnail({ name: file.name, mimeType: file.mimeType, blob: file.blob }, controller.signal)
				.then((result) => {
					if (active) {
						setDisplay(result.blob);
						setText(result.text ?? "");
					}
				})
				.catch(() => {});
		return () => {
			active = false;
			controller.abort();
		};
	}, [
		editable,
		video,
		image,
		file.imagePrepared,
		file.imageError,
		file.name,
		file.mimeType,
		file.blob,
		thumbnail.blob,
		thumbnail.name,
	]);
	return (
		<UploadTile as="div" name={file.name} kind={kind}>
			<button
				type="button"
				className="composer-file-preview"
				aria-label={t("composerAttachments.preview", { name: file.name })}
				onClick={onPreview}
			>
				{url ? (
					<img
						src={url}
						alt={file.name}
						className={`composer-file-image ${kind === "pdf" ? "composer-file-document-image" : ""}`}
					/>
				) : text ? (
					<pre className="composer-file-text" aria-hidden="true">
						{text}
					</pre>
				) : (
					<span className="composer-file-icon">
						<FileTypeIcon file={file} size={30} />
					</span>
				)}
				{video && url && !busy ? (
					<span className="attachment-video-play" aria-hidden="true">
						<Play size={20} fill="currentColor" />
					</span>
				) : null}
				{!url && !text ? (
					<span className="composer-file-name" title={file.name}>
						<span>{file.name}</span>
					</span>
				) : null}
			</button>
			{busy ? (
				<span role="status" className="composer-file-busy">
					<LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
					<span className="sr-only">
						{t(file.status === "preparing" ? "composerAttachments.preparing" : "chat.uploading")}
					</span>
				</span>
			) : null}
			{!busy && (file.status === "failed" || file.imageError) ? (
				<span className="composer-file-state text-[var(--color-danger)]">
					<TriangleAlert size={14} role="img" aria-label={t("chat.uploadFailed")} />
				</span>
			) : null}
			{onRemove ? (
				<button
					type="button"
					className="composer-file-remove"
					aria-label={t("chat.removeFile", { name: file.name })}
					onClick={onRemove}
					disabled={disabled}
				>
					<X size={14} aria-hidden="true" />
				</button>
			) : null}
		</UploadTile>
	);
}

export function ComposerFiles({
	files,
	disabled,
	sending,
	onRemove,
}: {
	files: DraftFile[];
	disabled: boolean;
	sending: boolean;
	onRemove?: (id: string) => void;
}) {
	const [previewId, setPreviewId] = useState<string | null>(null);
	const preview = files.find((file) => file.id === previewId);
	return (
		<>
			<div className="composer-files">
				{files.map((file) => (
					<DraftFileTile
						key={file.id}
						file={file}
						disabled={disabled}
						sending={sending}
						onRemove={onRemove ? () => onRemove(file.id) : undefined}
						onPreview={() => setPreviewId(file.id)}
					/>
				))}
			</div>
			{preview ? <AttachmentPreview file={preview} onClose={() => setPreviewId(null)} /> : null}
		</>
	);
}
