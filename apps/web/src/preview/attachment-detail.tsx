import type { Attachment } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { FileText, Film, Image, Music } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AttachmentReader, type ImageNavigation } from "./attachment-preview.tsx";
import { attachmentReadingPosition, type ReadingPosition } from "./attachment-reading-position.ts";
import { type PreviewFile, previewKind } from "./file-kind.ts";
import { usePreviewTranslation } from "./preview-i18n.ts";

type FetchableAttachment = Attachment & { load: () => Promise<Blob | undefined> };

export function useOpenAttachmentDetail() {
	const side = useOptionalSidePanel();
	return (file: PreviewFile | FetchableAttachment, imageNavigation?: ImageNavigation): boolean => {
		if (!side || !file.id) return false;
		const image = previewKind(file) === "image";
		if (image && "origin" in file && file.origin) return false;
		side.open({
			key: imageNavigation ? `image-gallery:${imageNavigation.galleryId}` : `attachment:${file.id}`,
			title: file.name,
			...(image ? { desktopHeader: "image" } : {}),
			icon: <AttachmentIcon file={file} />,
			content: (
				<AttachmentDetail
					file={file}
					imageNavigation={imageNavigation}
					readingPosition={
						previewKind(file) === "pdf" ? attachmentReadingPosition(side.resourceScope, file.id) : undefined
					}
				/>
			),
		});
		return true;
	};
}

function AttachmentIcon({ file }: { file: PreviewFile | FetchableAttachment }) {
	const kind = previewKind({ name: file.name, mimeType: file.mimeType });
	const Icon = kind === "image" ? Image : kind === "video" ? Film : kind === "audio" ? Music : FileText;
	return <Icon size={ICON_SIZE.sm} aria-hidden="true" />;
}

function AttachmentDetail({
	file,
	imageNavigation,
	readingPosition,
}: {
	file: PreviewFile | FetchableAttachment;
	imageNavigation?: ImageNavigation | undefined;
	readingPosition?: ReadingPosition | undefined;
}) {
	const { t } = useTranslation();
	const label = usePreviewTranslation();
	const supplied = "blob" in file ? file.blob : undefined;
	const load = "load" in file ? file.load : undefined;
	const fileKey = file.id ?? file.name;
	const [loaded, setLoaded] = useState<{ fileKey: string; blob: Blob }>();
	const [attempt, setAttempt] = useState(0);
	const [failed, setFailed] = useState<{ fileKey: string; attempt: number }>();
	const blob = supplied ?? (loaded?.fileKey === fileKey ? loaded.blob : undefined);
	useEffect(() => {
		if (blob || !load) return;
		let active = true;
		void load().then(
			(content) => {
				if (!active) return;
				if (content) setLoaded({ fileKey, blob: content });
				else setFailed({ fileKey, attempt });
			},
			() => {
				if (active) setFailed({ fileKey, attempt });
			},
		);
		return () => {
			active = false;
		};
	}, [blob, fileKey, load, attempt]);
	return (
		<AttachmentReader
			file={{ ...file, blob }}
			imageNavigation={imageNavigation}
			readingPosition={readingPosition}
			pending={
				<div className="attachment-reader-notice" role="status">
					{failed?.fileKey === fileKey && failed.attempt === attempt ? (
						<>
							<p>{t("chat.attachmentFailed")}</p>
							<Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>
								{t("app.retry")}
							</Button>
						</>
					) : (
						label("loading")
					)}
				</div>
			}
		/>
	);
}
