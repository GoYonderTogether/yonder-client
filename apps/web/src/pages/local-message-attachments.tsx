import { AttachmentTile } from "@yonder/chat-presentation";
import type { ConnectorInstance } from "@yonder/protocol";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeviceFilePreview } from "../lib/device-file-preview-session.ts";
import { supportsImagePreviewDownload } from "../lib/image-preview-download.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import { useVideoPoster } from "../lib/use-video-poster.ts";
import { AttachmentPreview, type ImageNavigation } from "../preview/attachment-preview.tsx";
import { previewKind } from "../preview/file-kind.ts";
import { AttachmentFolder } from "./attachment-folder.tsx";
import { DeviceFileLink } from "./device-file-link.tsx";
import {
	AttachmentButton,
	AttachmentLayout,
	galleryAt,
	useDisplayImage,
	useTileVisible,
} from "./message-attachment-layout.tsx";

type Copy = { connectionId: string; path: string; name: string };
type FileCard = Copy & { id: string; mimeType: string };

export function LocalMessageAttachments({ files, pending }: { files: Copy[]; pending: boolean }) {
	const [selected, select] = useState<string>();
	const attachments = files.map((file, index) => ({
		...file,
		id: `${file.connectionId}:${file.path}:${index}`,
		mimeType: "",
	}));
	const images = attachments.filter((file) => previewKind(file) === "image" && !/\.svg$/i.test(file.name));
	return (
		<AttachmentLayout
			self
			attachments={attachments}
			images={images}
			render={(file, hidden) => (
				<LocalTile
					key={file.id}
					file={file}
					hidden={hidden}
					pending={pending}
					selected={selected === file.id}
					select={select}
					navigation={galleryAt(images, images.indexOf(file), (next) => select(next.id))}
				/>
			)}
		/>
	);
}

type TileProps = {
	file: FileCard;
	pending: boolean;
	selected: boolean;
	select: (id?: string) => void;
	navigation: ImageNavigation | undefined;
};
function LocalTile({ hidden, ...props }: TileProps & { hidden: boolean }) {
	const { file, pending, selected } = props;
	const card = useRef<HTMLDivElement>(null);
	const kind = previewKind(file);
	const media = kind === "video" || (kind === "image" && !/\.svg$/i.test(file.name));
	// Keep the measured media tile mounted after first exposure so scrolling preserves row height.
	const visible = useTileVisible(card, hidden || !media, true);
	return (
		<AttachmentTile as="div" elementRef={card}>
			<DeviceFileLink
				reference={file}
				renderTrigger={(source, open, disabled) =>
					source && source.scope === "device" && media && (selected || (!hidden && visible)) ? (
						<LocalMedia {...props} source={source} open={open} disabled={disabled} />
					) : (
						<AttachmentButton
							attachment={file}
							media={false}
							pending={pending}
							showPlay={kind === "video"}
							onOpen={open}
							disabled={disabled}
						/>
					)
				}
			/>
			{!pending && !hidden && supportsImagePreviewDownload() && <AttachmentFolder card={card} target={file} />}
		</AttachmentTile>
	);
}

function LocalMedia({
	file,
	pending,
	selected,
	select,
	navigation,
	source,
	open,
	disabled,
}: TileProps & {
	source: ConnectorInstance;
	open: () => void;
	disabled: boolean;
}) {
	const { t } = useTranslation();
	const video = previewKind(file) === "video";
	const { document, progress, refresh } = useDeviceFilePreview(source, file.path, false, !selected);
	const head = document && "head" in document ? document.head : undefined;
	const blob = head?.kind === "file" ? head.blob : undefined;
	const image = useDisplayImage(video ? undefined : blob, file.name);
	const poster = useVideoPoster(video ? blob : undefined);
	const url = useObjectUrl(video ? poster : image);
	const media = Boolean(url || (!video && progress.checking));
	return (
		<>
			<AttachmentButton
				attachment={file}
				media={media}
				url={url}
				showPlay={video && !url}
				pending={pending}
				disabled={disabled}
				onOpen={() => (blob ? select(file.id) : open())}
			/>
			{selected && (
				<AttachmentPreview
					file={{ name: file.name, mimeType: blob?.type ?? "", blob }}
					imageNavigation={navigation}
					onClose={() => select()}
					pending={
						blob ? null : progress.checking ? (
							<p role="status">{t("app.loading")}</p>
						) : (
							<button type="button" onClick={refresh}>
								{t("app.retry")}
							</button>
						)
					}
				/>
			)}
		</>
	);
}
