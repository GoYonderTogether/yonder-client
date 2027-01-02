import { Image, Button as NativeButton, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { fileType } from "@yonder/chat-model";
import { AttachmentTile } from "@yonder/chat-presentation";
import type { Attachment } from "@yonder/protocol";
import { useEffect, useState } from "react";
import { useVisibleImage } from "../../components/visible-image";
import { t } from "../../lib/i18n";
import { downloadAttachment, useSession } from "../../lib/runtime";
import { ChatView } from "./host";

// Native Image lacks the browser's intrinsic sizing. Cap the width by both axes once decoded.
export function ChatThumbnail({
	src,
	draft,
	timeline,
	onSizeChange,
}: {
	src: string;
	draft?: boolean;
	timeline?: boolean | undefined;
	onSizeChange?: (() => void) | undefined;
}) {
	const [ratio, setRatio] = useState(1);
	const width = timeline ? Math.min(6, ratio * 8) : Math.min(1, ratio) * (draft ? 3 : 4);
	return (
		<Image
			className={draft ? "composer-file-image" : "message-attachment-image"}
			src={src}
			mode="widthFix"
			style={{ width: `calc(var(--control-md) * ${width})` }}
			onLoad={({ detail }) => {
				const aspect = Number(detail.width) / Number(detail.height);
				if (Number.isFinite(aspect) && aspect > 0) setRatio(aspect);
				onSizeChange?.();
			}}
		/>
	);
}

export function MessageAttachment({
	file,
	localPath,
	timeline,
	persistent = true,
	onSizeChange,
}: {
	file: Attachment;
	localPath?: string;
	timeline?: boolean;
	persistent?: boolean;
	onSizeChange?: () => void;
}) {
	const [loaded, setLoaded] = useState<{ fileId: string; owner: string; path: string; persistent: boolean }>();
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(false);
	const [previewing, setPreviewing] = useState(false);
	const { memberId } = useSession();
	const { id: fileId, kind, name } = file;
	const image = kind === "image";
	const path =
		localPath ??
		(loaded && loaded.owner === memberId && loaded.fileId === fileId && loaded.persistent === persistent
			? loaded.path
			: "");
	const { id, visible } = useVisibleImage(image, timeline ? undefined : ".mini-message-list");
	useEffect(() => {
		if (localPath || !image || !visible || !memberId) return;
		let active = true;
		setError("");
		setLoading(true);
		void downloadAttachment({ id: fileId, kind, name }, "thumb", persistent)
			.then((value) => {
				if (active) setLoaded({ fileId, owner: memberId, path: value, persistent });
			})
			.catch(() => {
				if (active) setError(t("下载失败，请重试", "Download failed. Try again."));
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [fileId, image, kind, localPath, memberId, name, persistent, visible]);
	const open = async () => {
		try {
			setError("");
			setPreviewing(true);
			const local = localPath ?? (await downloadAttachment(file, "original", persistent));
			if (image) await Taro.previewImage({ urls: [local], current: local });
			else if (file.kind === "audio") {
				const audio = Taro.createInnerAudioContext();
				audio.src = local;
				audio.onEnded(() => audio.destroy());
				audio.onError(() => {
					audio.destroy();
					setError(t("音频播放失败", "Audio playback failed"));
				});
				audio.play();
			} else await Taro.openDocument({ filePath: local, showMenu: true });
		} catch {
			setError(t("下载失败，请重试", "Download failed. Try again."));
		} finally {
			setPreviewing(false);
		}
	};
	const extension = file.name.split(".").at(-1)?.toUpperCase() || file.mimeType;
	return (
		<AttachmentTile as={ChatView} id={file.id}>
			<NativeButton
				className={`message-attachment-open ${image ? "message-attachment-media" : "message-attachment-file"}`}
				ariaLabel={
					error
						? t("附件下载失败，点击重试", "Attachment download failed, tap to retry")
						: `${t("打开附件", "Open attachment")} ${file.name}`
				}
				disabled={previewing || loading || undefined}
				onClick={() => void open()}
			>
				{image ? (
					<View id={id}>
						{path ? (
							<ChatThumbnail src={path} timeline={timeline} onSizeChange={onSizeChange} />
						) : (
							<View className="message-attachment-image mini-chat-attachment-placeholder">
								<Text>{error ? t("点击重试", "Tap to retry") : t("正在加载…", "Loading…")}</Text>
							</View>
						)}
					</View>
				) : (
					<>
						<View className="message-attachment-caption">
							<Text className="message-attachment-name">{file.name}</Text>
							<Text className="message-attachment-caption-size">
								{error
									? `${t("下载失败", "Download failed")} · ${t("重试", "Retry")}`
									: `${extension} · ${Math.ceil(file.size / 1024)} KB`}
							</Text>
						</View>
						<View className="message-attachment-icon">
							<View className={`mini-file-glyph mini-file-glyph-${fileType(name, file.mimeType)}`} ariaHidden />
						</View>
					</>
				)}
			</NativeButton>
			{error && image ? (
				<View className="message-attachment-error" role="alert">
					<Text className="mini-error">
						{error} · {t("点击重试", "Tap to retry")}
					</Text>
				</View>
			) : null}
		</AttachmentTile>
	);
}
