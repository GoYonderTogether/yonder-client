import { useEffect, useRef, useState } from "react";
import { useObjectUrl } from "../lib/use-object-url.ts";
import type { PreviewFile } from "./file-kind.ts";
import { usePreviewTranslation } from "./preview-i18n.ts";

export function MediaPreview({
	file,
	kind,
	pauseWhenHidden = false,
}: {
	file: PreviewFile;
	kind: "audio" | "video";
	pauseWhenHidden?: boolean;
}) {
	const t = usePreviewTranslation();
	const ref = useRef<HTMLMediaElement>(null);
	const [failedUrl, setFailedUrl] = useState<string>();
	const empty = file.blob.size === 0;
	const url = useObjectUrl(empty ? undefined : file.blob);
	const failed = failedUrl === url;
	const fail = () => setFailedUrl(url);
	useEffect(() => {
		if (!url || failed) return;
		const element = ref.current;
		// Some WebViews expose only an audio track for AVI and never dispatch a media error.
		if (element && kind === "video" && /\.avi$/i.test(file.name) && !element.canPlayType("video/x-msvideo")) {
			setFailedUrl(url);
		}
		return () => {
			element?.pause();
			element?.removeAttribute("src");
			element?.load();
		};
	}, [url, failed, file.name, kind]);
	useEffect(() => {
		const element = ref.current;
		if (!url || failed || !element || !pauseWhenHidden) return;
		const observer = new IntersectionObserver(([entry]) => {
			if (entry && !entry.isIntersecting && !element.paused) element.pause();
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [pauseWhenHidden, url, failed]);
	if (empty || failed)
		return (
			<p className="attachment-reader-notice" role="status">
				{empty ? t("empty") : t("mediaFailed")}
			</p>
		);
	return (
		<div className="attachment-media-reader">
			{kind === "audio" ? (
				// biome-ignore lint/a11y/useMediaCaption: arbitrary uploaded media has no associated captions available.
				<audio
					key={url}
					ref={ref as React.RefObject<HTMLAudioElement>}
					controls
					src={url || undefined}
					preload="metadata"
					onError={fail}
				/>
			) : (
				// biome-ignore lint/a11y/useMediaCaption: arbitrary uploaded media has no associated captions available.
				<video
					key={url}
					ref={ref as React.RefObject<HTMLVideoElement>}
					controls
					playsInline
					onLoadedData={({ currentTarget }) => {
						if (!currentTarget.videoWidth || !currentTarget.videoHeight) fail();
					}}
					src={url || undefined}
					preload="metadata"
					onError={fail}
				/>
			)}
		</div>
	);
}
