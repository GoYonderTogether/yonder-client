import { cn } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { useObjectUrl } from "../../lib/use-object-url.ts";

export function AccountCover({ id, video }: { id: string; video: boolean }) {
	const api = useApi();
	return <StoryCover resource={id} load={api.inspirationCover} video={video} />;
}

export function StoryCover({
	resource,
	video,
	load,
}: {
	resource: string;
	video: boolean;
	load: (resource: string, signal: AbortSignal) => Promise<Blob>;
}) {
	const [blob, setBlob] = useState<Blob>();
	const [failed, setFailed] = useState(false);
	const [portrait, setPortrait] = useState(false);
	const url = useObjectUrl(blob);
	useEffect(() => {
		const controller = new AbortController();
		void load(resource, controller.signal)
			.then((image) => {
				if (!controller.signal.aborted && /^image\/(png|jpeg|webp|avif)$/i.test(image.type)) setBlob(image);
			})
			.catch(() => {
				// An unavailable cover leaves the original link and feedback controls usable.
			});
		return () => controller.abort();
	}, [load, resource]);
	if (failed || !url) return null;
	return (
		<div
			data-portrait={portrait || undefined}
			className={cn(
				"relative w-fit overflow-hidden rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)]",
				portrait ? "max-w-[min(30%,7rem)] shrink-0" : "max-w-full",
			)}
		>
			<img
				src={url}
				referrerPolicy="no-referrer"
				alt=""
				className="block h-auto w-auto max-h-[min(28dvh,var(--width-menu))] max-w-full"
				onLoad={({ currentTarget: img }) => setPortrait(img.naturalHeight > img.naturalWidth)}
				onError={() => setFailed(true)}
			/>
			{video && (
				<span className="glass-control absolute bottom-[var(--spacing-3)] start-[var(--spacing-3)] grid size-[var(--control-md)] place-items-center">
					<Play size={ICON_SIZE.sm} fill="currentColor" aria-hidden />
				</span>
			)}
		</div>
	);
}
