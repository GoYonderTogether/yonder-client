import { GesturePanel } from "@yonder/ui-shell";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import type { PreviewFile } from "./file-kind.ts";
import { ImagePreview } from "./image-preview.tsx";
import { usePreviewTranslation } from "./preview-i18n.ts";
import { usePreviewHistory } from "./use-preview-history.ts";
import "./preview.css";

type PhotoProps = {
	alt: string;
	origin?: HTMLElement | null | undefined;
	onClose: () => void;
	onSwipe?: ((direction: -1 | 1) => void) | undefined;
	canPrevious?: boolean | undefined;
	canNext?: boolean | undefined;
	actions?: ReactNode;
} & ({ src: string } | { file: PreviewFile | undefined; pending?: ReactNode });

// Animate a center crop of the fitted photo so the thumbnail never stretches.
function transition(image: HTMLImageElement, origin: HTMLElement | null | undefined, closing: boolean) {
	if (!origin?.isConnected || !image.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	const rect = origin.getBoundingClientRect();
	const box = image.getBoundingClientRect();
	if (!box.width || !box.height || !rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight) return;
	const ratio = Math.max(rect.width / box.width, rect.height / box.height);
	const x = rect.left + rect.width / 2 - box.left - box.width / 2;
	const y = rect.top + rect.height / 2 - box.top - box.height / 2;
	const insetX = Math.max(0, (box.width - rect.width / ratio) / 2);
	const insetY = Math.max(0, (box.height - rect.height / ratio) / 2);
	const small = {
		transform: `translate(${x}px, ${y}px) scale(${ratio})`,
		clipPath: `inset(${insetY}px ${insetX}px round var(--radius-card))`,
	};
	const full = { transform: getComputedStyle(image).transform, clipPath: "inset(0px 0px round 0px)" };
	return image.animate(closing ? [full, small] : [small, full], {
		duration: closing ? 240 : 370,
		easing: "cubic-bezier(.22,.75,.2,1)",
		fill: closing ? "forwards" : "none",
	});
}

export function PhotoViewer(props: PhotoProps) {
	const { alt, origin, onClose, onSwipe, canNext = true, canPrevious = true, actions } = props;
	const t = usePreviewTranslation();
	const photo = "src" in props ? { name: alt, src: props.src } : props.file;
	const layer = useRef<HTMLDivElement>(null);
	const entered = useRef(false);
	const closing = useRef(false);
	function close() {
		if (closing.current) return;
		const image = layer.current?.querySelector<HTMLImageElement>(".attachment-image-area img");
		const animation = image && transition(image, origin, true);
		if (!animation) return onClose();
		closing.current = true;
		layer.current?.setAttribute("data-closing", "");
		animation.finished.then(onClose, onClose);
	}
	usePreviewHistory(close);
	function move(direction: -1 | 1) {
		if (!closing.current && (direction === 1 ? canNext : canPrevious)) onSwipe?.(direction);
	}
	return createPortal(
		// biome-ignore lint/a11y/noStaticElementInteractions: gallery shortcuts bubble from the active panel
		<div
			className="attachment-preview-layer photo-viewer"
			ref={layer}
			onKeyDown={(event) => {
				if (!onSwipe || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
				event.preventDefault();
				event.stopPropagation();
				move(event.key === "ArrowLeft" ? -1 : 1);
			}}
		>
			<GesturePanel
				open
				initial={false}
				layerKey="attachment-preview"
				modal
				priority={40}
				label={t("preview", { name: alt })}
				onBack={close}
				className="attachment-reader"
			>
				<header className="attachment-reader-header">
					<h2 title={alt}>{alt}</h2>
					{actions}
					{onSwipe && (
						<>
							<button
								type="button"
								aria-label={t("previousImage")}
								aria-disabled={!canPrevious}
								className="aria-disabled:opacity-40"
								onClick={() => move(-1)}
							>
								<ChevronLeft />
							</button>
							<button
								type="button"
								aria-label={t("nextImage")}
								aria-disabled={!canNext}
								className="aria-disabled:opacity-40"
								onClick={() => move(1)}
							>
								<ChevronRight />
							</button>
						</>
					)}
					<button type="button" aria-label={t("close")} title={t("close")} onClick={close}>
						<X />
					</button>
				</header>
				{photo ? (
					<ImagePreview
						key={"src" in photo ? photo.src : (photo.id ?? alt)}
						file={photo}
						onClose={close}
						onSwipe={onSwipe ? move : undefined}
						canRotate
						onReady={(image) => {
							if (entered.current) return;
							entered.current = true;
							transition(image, origin, false);
						}}
					/>
				) : "pending" in props ? (
					props.pending
				) : null}
			</GesturePanel>
		</div>,
		document.body,
	);
}
