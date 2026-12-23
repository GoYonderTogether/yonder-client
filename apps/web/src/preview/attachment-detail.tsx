import type { Attachment } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { FileText, Music } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AttachmentReader } from "./attachment-preview.tsx";
import { attachmentReadingPosition, type ReadingPosition } from "./attachment-reading-position.ts";
import { type PreviewFile, previewKind } from "./file-kind.ts";
import { usePreviewTranslation } from "./preview-i18n.ts";

type FetchableAttachment = Attachment & { load: () => Promise<Blob | undefined> };

export function useOpenAttachmentDetail() {
	const side = useOptionalSidePanel();
	return (file: PreviewFile | FetchableAttachment): boolean => {
		if (!side || !file.id) return false;
		const kind = previewKind(file);
		if (kind === "image" || kind === "video") return false;
		side.open({
			key: `attachment:${file.id}`,
			title: file.name,
			icon:
				kind === "audio" ? (
					<Music size={ICON_SIZE.sm} aria-hidden="true" />
				) : (
					<FileText size={ICON_SIZE.sm} aria-hidden="true" />
				),
			content: (
				<AttachmentDetail
					file={file}
					readingPosition={kind === "pdf" ? attachmentReadingPosition(side.resourceScope, file.id) : undefined}
				/>
			),
		});
		return true;
	};
}

function AttachmentDetail({
	file,
	readingPosition,
}: {
	file: PreviewFile | FetchableAttachment;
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
