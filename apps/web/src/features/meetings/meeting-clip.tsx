import { formatMeetingTime } from "@yonder/protocol";
import { useApi } from "@yonder/ui-data";
import { Play, Video } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useObjectUrl } from "../../lib/use-object-url.ts";

function ClipPlayer({ meetingId, id }: { meetingId: string; id: string }) {
	const api = useApi();
	const { t } = useTranslation();
	const [blob, setBlob] = useState<Blob>();
	const [failed, setFailed] = useState(false);
	const url = useObjectUrl(blob);
	useEffect(() => {
		const controller = new AbortController();
		async function load() {
			const { url } = await api.recordingClipDownload(meetingId, id);
			const response = await fetch(url, { signal: controller.signal, credentials: "omit" });
			if (!response.ok) throw new Error("clip_unavailable");
			const bytes = await response.blob();
			if (!controller.signal.aborted) setBlob(bytes);
		}
		void load().catch(() => {
			if (!controller.signal.aborted) setFailed(true);
		});
		return () => controller.abort();
	}, [api, meetingId, id]);
	if (failed) return <p role="alert">{t("meetingRecorder.clipUnavailable")}</p>;
	return url ? (
		<video
			className="max-w-full"
			aria-label={t("meetingRecorder.videoMode")}
			src={url}
			controls
			muted
			autoPlay
			playsInline
			onError={() => setFailed(true)}
		/>
	) : (
		<p role="status">{t("app.loading")}</p>
	);
}

export function MeetingClip({
	item,
	live = false,
	action,
}: {
	item: { meetingId?: string; id: string; durationMs: number; atMs: number };
	action?: ReactNode;
	live?: boolean;
}) {
	const { t } = useTranslation();
	const [playing, setPlaying] = useState(false);
	return (
		<figure className="meeting-transcript-entry">
			<time>{live ? formatMeetingTime(item.atMs) : `[${formatMeetingTime(item.atMs)}]`}</time>
			<button
				type="button"
				className="meeting-transcript-clip"
				aria-expanded={playing}
				disabled={!item.meetingId}
				onClick={() => setPlaying(!playing)}
			>
				{live ? <Play size={18} fill="currentColor" aria-hidden="true" /> : <Video size={18} aria-hidden="true" />}
				<span className="meeting-clip-duration">
					{t("meetingRecorder.videoClip", {
						duration: t("meetingRecorder.cardSeconds", { seconds: Math.max(1, Math.round(item.durationMs / 1000)) }),
					})}
				</span>
			</button>
			{playing && action}
			{playing && item.meetingId ? <ClipPlayer meetingId={item.meetingId} id={item.id} /> : null}
		</figure>
	);
}
