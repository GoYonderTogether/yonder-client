import { GesturePanel } from "@yonder/ui-shell";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { TapButton } from "../lib/tap-button.tsx";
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

// A virtualized row may reuse its thumbnail while the gallery is open.
function trackThumbnail(origin: HTMLElement | null | undefined) {
	const thumb = origin instanceof HTMLImageElement ? origin : origin?.querySelector("img");
	const src = thumb?.src;
	return () => {
		if (!thumb?.isConnected || !origin?.contains(thumb) || thumb.src !== src || !thumb.naturalWidth) return;
		const rect = thumb.getBoundingClientRect();
		if (
			!rect.width ||
			!rect.height ||
			rect.right <= 0 ||
			rect.bottom <= 0 ||
			rect.left >= innerWidth ||
			rect.top >= innerHeight
		)
			return;
		return thumb;
	};
}

function canAnimate(image: HTMLImageElement) {
	return typeof image.animate === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Animate a center crop of the fitted photo so the thumbnail never stretches.
function transition(image: HTMLImageElement, thumb: HTMLImageElement | undefined, closing: boolean) {
	if (!canAnimate(image)) return;
	const box = image.getBoundingClientRect();
	if (!box.width || !box.height) return;
	if (!thumb || image.style.transform) {
		return image.animate(
			{ opacity: closing ? [1, 0] : [0, 1] },
			{ duration: 160, fill: closing ? "forwards" : "none" },
		);
	}
	const rect = thumb.getBoundingClientRect();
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
	const animation = image.animate(closing ? [full, small] : [small, full], {
		duration: closing ? 240 : 370,
		easing: "cubic-bezier(.22,.75,.2,1)",
		fill: closing ? "forwards" : "none",
	});
	// Keep layout and focus intact. Cancellation and unmount restore the thumbnail too.
	const mask = thumb.animate({ opacity: [0, 0] }, { duration: 1, fill: "both" });
	const restore = () => mask.cancel();
	animation.finished.then(restore, restore);
	return animation;
}

export function PhotoViewer(props: PhotoProps) {
	const { alt, origin, onClose, onSwipe, canNext = true, canPrevious = true, actions } = props;
	const t = usePreviewTranslation();
	const photo = "src" in props ? { name: alt, src: props.src } : props.file;
	const layer = useRef<HTMLDivElement>(null);
	const entered = useRef(false);
	const thumbnail = useRef<ReturnType<typeof trackThumbnail>>(undefined);
	const motion = useRef<Animation | undefined>(undefined);
	useLayoutEffect(() => {
		thumbnail.current = trackThumbnail(origin);
		return () => motion.current?.cancel();
	}, [origin]);
	const closing = useRef(false);
	function close() {
		if (closing.current) return;
		const image = layer.current?.querySelector<HTMLImageElement>(".attachment-image-area img");
		closing.current = true;
		const target = thumbnail.current?.();
		let animation = motion.current;
		if (image && target && canAnimate(image) && animation?.playState === "running") {
			animation.reverse();
		} else {
			animation?.cancel();
			animation = image ? transition(image, target, true) : undefined;
		}
		if (!animation) return onClose();
		motion.current = animation;
		layer.current?.setAttribute("data-closing", "");
		// Even reversing the full entrance takes at most 370 ms. A stalled animation
		// must not leave an invisible modal intercepting input over the chat.
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(deadline);
			if (layer.current) onClose();
		};
		const deadline = setTimeout(finish, 500);
		animation.finished.then(finish, finish);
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
				stationary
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
					<TapButton title={t("close")} onClick={close}>
						<X />
					</TapButton>
				</header>
				{photo ? (
					<ImagePreview
						key={"src" in photo ? photo.src : (photo.id ?? alt)}
						file={photo}
						onClose={close}
						onSwipe={onSwipe ? move : undefined}
						canRotate
						onReady={(image) => {
							if (entered.current || closing.current) return;
							entered.current = true;
							motion.current = transition(image, thumbnail.current?.(), false);
						}}
					/>
				) : "pending" in props ? (
					props.pending
				) : null}
			</GesturePanel>
		</div>,
		origin?.closest("dialog[open]") ?? document.body,
	);
}
