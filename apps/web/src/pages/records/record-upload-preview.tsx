import type { Attachment } from "@yonder/protocol";
import { IconButton, Menu } from "@yonder/ui-components";
import { Ellipsis, FileText, Pause, Play, RotateCcw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { useAttachmentBlob } from "../../preview/use-attachment-blob.ts";
import { durationLabel } from "./record-time.ts";

export type Upload = { id: string; file?: File; attachment?: Attachment; voice?: boolean };
type Props = { upload: Upload; onRemove: () => void; onRetake: () => void };

export function Preview(props: Props) {
	const { file, attachment } = props.upload;
	if (
		!file &&
		attachment &&
		!attachment.expiredAt &&
		(attachment.kind === "image" || (attachment.kind === "audio" && attachment.name === "voice.wav"))
	) {
		return <SavedPreview {...props} attachment={attachment} />;
	}
	return <MediaPreview {...props} blob={file} />;
}

function SavedPreview({ attachment, ...props }: Props & { attachment: Attachment }) {
	const { load, blob } = useAttachmentBlob(attachment, attachment.kind === "image" ? "thumb" : "original");
	useEffect(() => {
		void load();
	}, [load]);
	return <MediaPreview {...props} blob={blob} />;
}

function MediaPreview({ blob, ...props }: Props & { blob: Blob | undefined }) {
	const { t } = useTranslation();
	const { upload, onRemove } = props;
	const { file, attachment } = upload;
	const name = file?.name ?? attachment?.name ?? "";
	const bytes = file?.size ?? attachment?.size ?? 0;
	const src = useObjectUrl(blob && /^(image|audio)\//.test(blob.type) ? blob : undefined);
	if (src && blob?.type.startsWith("audio/"))
		return <AudioPreview {...props} src={src} name={name} voice={!!upload.voice || !file} />;
	return (
		<div className="record-preview">
			{src ? (
				<img alt={name} src={src} />
			) : (
				<>
					<FileText size={22} aria-hidden />
					<span title={name}>
						{name}
						<small>
							{bytes < 1024
								? `${bytes} B`
								: bytes < 1048576
									? `${Math.round(bytes / 1024)} KB`
									: `${(bytes / 1048576).toFixed(1)} MB`}
						</small>
					</span>
				</>
			)}
			<IconButton aria-label={t("records.removeFile", { name })} onClick={onRemove}>
				<X />
			</IconButton>
		</div>
	);
}

function AudioPreview({
	src,
	name,
	voice,
	onRemove,
	onRetake,
}: Omit<Props, "upload"> & { src: string; name: string; voice: boolean }) {
	const { t } = useTranslation();
	const audio = useRef<HTMLAudioElement>(null);
	const [playing, setPlaying] = useState(false);
	const [duration, setDuration] = useState(0);
	const [failed, setFailed] = useState(false);
	const label = voice ? t("records.searchTypes.recording") : name;
	function toggle() {
		const player = audio.current;
		if (!player) return;
		if (!player.paused) {
			player.pause();
			return;
		}
		for (const other of player.closest("fieldset")?.querySelectorAll("audio") ?? [])
			if (other !== player && !other.paused) other.pause();
		setFailed(false);
		void player.play().catch((err) => {
			if (err.name !== "AbortError") setFailed(true);
		});
	}
	return (
		<div className="record-audio">
			{/* biome-ignore lint/a11y/useMediaCaption: Personal recording preview without a transcript. */}
			<audio
				ref={audio}
				src={src}
				preload="metadata"
				onDurationChange={(e) => setDuration(e.currentTarget.duration)}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onEnded={() => setPlaying(false)}
				onError={() => setFailed(true)}
			/>
			<button
				type="button"
				aria-label={t(playing ? "records.pauseAudio" : "records.listen")}
				title={label}
				onClick={toggle}
			>
				{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
				<span>{label}</span>
				{Number.isFinite(duration) && duration > 0 && (
					<time>{durationLabel(Math.ceil(duration) * 1000).replace(/^0/, "")}</time>
				)}
			</button>
			<Menu
				label={t("records.more")}
				items={[
					...(voice ? [{ id: "retake", label: t("records.retake"), icon: <RotateCcw /> }] : []),
					{
						id: "remove",
						label: voice ? t("records.removeVoice") : t("records.removeFile", { name }),
						icon: <Trash2 />,
						tone: "danger",
					},
				]}
				trigger={(props) => (
					<IconButton {...props} aria-label={t("records.more")}>
						<Ellipsis />
					</IconButton>
				)}
				onSelect={(id) => (id === "retake" ? onRetake() : onRemove())}
			/>
			{failed && <span role="alert">{t("records.audioError")}</span>}
		</div>
	);
}
