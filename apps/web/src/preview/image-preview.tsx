import { useShellChrome, WindowGlyph } from "@yonder/ui-shell";
import { Maximize, Minus, Plus, RotateCw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ensureDisplayBlob } from "../lib/image-display.ts";
import { useObjectUrl } from "../lib/use-object-url.ts";
import type { PreviewFile } from "./file-kind.ts";
import { FloatingMediaToolbar } from "./floating-media-toolbar.tsx";
import { usePhotoRotation } from "./photo-rotation.tsx";
import { usePreviewTranslation } from "./preview-i18n.ts";
import { useImageZoom } from "./use-image-zoom.ts";

export function ImagePreview({
	file,
	onClose,
	onSwipe,
	canRotate = false,
	onReady,
	onExpand,
}: {
	file: PreviewFile | { name: string; src: string };
	onReady?: (image: HTMLImageElement) => void;
	onExpand?: ((image: HTMLImageElement) => void) | undefined;
	onClose?: (() => void) | undefined;
	onSwipe?: ((direction: -1 | 1) => void) | undefined;
	canRotate?: boolean;
}) {
	const t = usePreviewTranslation();
	const area = useRef<HTMLButtonElement>(null);
	const [display, setDisplay] = useState<Blob>();
	const [imageSize, setImageSize] = useState<{ url: string; width: number; height: number }>();
	const [error, setError] = useState(false);
	const { turns: quarterTurns, rotate } = usePhotoRotation("id" in file ? file.id : undefined);
	const { desktop } = useShellChrome();
	const { scale, requested, zoom } = useImageZoom(area, desktop === true);
	const [offset, setOffset] = useState({ x: 0, y: 0 });
	const [dragY, setDragY] = useState(0);
	const points = useRef(new Map<number, { x: number; y: number }>());
	const gesture = useRef({ distance: 0, scale: 1, x: 0, y: 0, moved: false, blank: false, dismissing: false });
	const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const original = "blob" in file ? file.blob : undefined;
	const localUrl = useObjectUrl(display);
	const url = "src" in file ? file.src : localUrl;
	const clearDragOpacity = () => {
		area.current?.closest<HTMLElement>(".photo-viewer")?.style.removeProperty("--photo-drag-opacity");
	};
	useEffect(
		() => () => {
			clearTimeout(tapTimer.current);
			area.current?.closest<HTMLElement>(".photo-viewer")?.style.removeProperty("--photo-drag-opacity");
		},
		[],
	);
	useLayoutEffect(() => {
		const img = area.current?.querySelector("img");
		if (img && imageSize?.url === url) onReady?.(img);
	}, [imageSize, url, onReady]);
	const sideways = quarterTurns % 2 === 1;
	const availableWidth = sideways ? "100cqh" : "100cqw";
	const availableHeight = sideways ? "100cqw" : "100cqh";
	// Change the image box itself rather than scaling a composited, fitted preview.
	const width = imageSize
		? `calc(min(${imageSize.width}px, ${availableWidth}, ${availableHeight} * ${imageSize.width / imageSize.height}) * ${scale})`
		: 0;
	function reset() {
		zoom(1);
		setOffset({ x: 0, y: 0 });
	}
	useEffect(() => {
		let active = true;
		// Each photo is keyed by the caller. Upgrading its thumbnail to the original
		// must preserve the mounted image, gesture state and current zoom.
		setError(false);
		if (!original) return;
		void ensureDisplayBlob(original, file.name)
			.then((blob) => {
				if (active) setDisplay(blob);
			})
			.catch(() => {
				if (active) setError(true);
			});
		return () => {
			active = false;
		};
	}, [original, file.name]);
	if (error)
		return (
			<p className="attachment-reader-notice" role="status">
				{t("failed")}
			</p>
		);
	return (
		<div className="attachment-image-reader">
			<FloatingMediaToolbar
				summary={<output>{Math.round(scale * 100)}%</output>}
				label={t("mediaTools")}
				collapseLabel={t("collapseTools")}
			>
				<button
					type="button"
					aria-label={t("zoomOut")}
					title={t("zoomOut")}
					onClick={() => zoom(requested.current / 1.25)}
				>
					<Minus size={18} strokeWidth={1.6} aria-hidden="true" />
				</button>
				<output>{Math.round(scale * 100)}%</output>
				<button
					type="button"
					aria-label={t("zoomIn")}
					title={t("zoomIn")}
					onClick={() => zoom(requested.current * 1.25)}
				>
					<Plus size={18} strokeWidth={1.6} aria-hidden="true" />
				</button>
				{canRotate ? (
					<button
						type="button"
						aria-label={t("rotate")}
						title={t("rotate")}
						onClick={() => {
							rotate();
							reset();
						}}
					>
						<RotateCw size={18} strokeWidth={1.6} aria-hidden="true" />
					</button>
				) : null}
				{onExpand && (
					<button
						type="button"
						aria-label={t("fullscreen")}
						title={t("fullscreen")}
						disabled={!imageSize}
						onClick={() => {
							const img = area.current?.querySelector("img");
							if (img) onExpand(img);
						}}
					>
						<WindowGlyph kind="expand" />
					</button>
				)}
				<button type="button" aria-label={t("fit")} title={t("fit")} onClick={reset}>
					<Maximize size={18} strokeWidth={1.6} aria-hidden="true" />
				</button>
			</FloatingMediaToolbar>
			<button
				type="button"
				ref={area}
				className="attachment-image-area"
				aria-label={t("preview", { name: file.name })}
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					if (event.pointerType === "mouse") area.current?.setPointerCapture(event.pointerId);
					points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
					gesture.current.moved = points.current.size > 1;
					gesture.current.dismissing = false;
					gesture.current.blank = event.target === event.currentTarget;
					gesture.current.x = event.clientX;
					gesture.current.y = event.clientY;
					const [first, second] = [...points.current.values()];
					if (first && second) {
						clearTimeout(tapTimer.current);
						setDragY(0);
						clearDragOpacity();
						gesture.current.distance = Math.hypot(first.x - second.x, first.y - second.y);
						gesture.current.scale = requested.current;
					}
				}}
				onPointerMove={(event) => {
					const previous = points.current.get(event.pointerId);
					if (!previous) return;
					const delta = { x: event.clientX - previous.x, y: event.clientY - previous.y };
					const totalDx = event.clientX - gesture.current.x;
					const totalDy = event.clientY - gesture.current.y;
					if (Math.hypot(totalDx, totalDy) > 4) gesture.current.moved = true;
					points.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
					const [first, second] = [...points.current.values()];
					if (first && second && gesture.current.distance) {
						zoom(
							(gesture.current.scale * Math.hypot(first.x - second.x, first.y - second.y)) / gesture.current.distance,
						);
					} else if (scale > 1) {
						setOffset((value) => ({ x: value.x + delta.x, y: value.y + delta.y }));
					} else if (
						!desktop &&
						onClose &&
						points.current.size === 1 &&
						(gesture.current.dismissing || (totalDy > 10 && Math.abs(totalDy) > Math.abs(totalDx) * 1.2))
					) {
						gesture.current.dismissing = true;
						const nextY = Math.max(0, totalDy);
						setDragY(nextY);
						area.current
							?.closest<HTMLElement>(".photo-viewer")
							?.style.setProperty("--photo-drag-opacity", String(Math.max(0, 1 - nextY / 320)));
					}
				}}
				onPointerUp={(event) => {
					if (!points.current.has(event.pointerId)) return;
					const dx = event.clientX - gesture.current.x;
					const dy = event.clientY - gesture.current.y;
					if (Math.hypot(dx, dy) > 4) gesture.current.moved = true;
					if (gesture.current.dismissing) {
						gesture.current.dismissing = false;
						gesture.current.moved = true;
						points.current.delete(event.pointerId);
						if (!points.current.size) gesture.current.distance = 0;
						clearDragOpacity();
						if (dy > 100 && onClose) {
							setDragY(0);
							onClose();
						} else {
							setDragY(0);
						}
						return;
					}
					if (
						onSwipe &&
						scale === 1 &&
						points.current.size === 1 &&
						!gesture.current.distance &&
						Math.abs(dx) > 45 &&
						Math.abs(dx) > Math.abs(dy) * 1.5
					) {
						gesture.current.moved = true;
						onSwipe(dx > 0 ? -1 : 1);
					}
					points.current.delete(event.pointerId);
					if (!points.current.size) gesture.current.distance = 0;
				}}
				onPointerCancel={() => {
					gesture.current.moved = true;
					gesture.current.dismissing = false;
					setDragY(0);
					clearDragOpacity();
					points.current.clear();
					gesture.current.distance = 0;
				}}
				onLostPointerCapture={(event) => {
					if (points.current.delete(event.pointerId)) gesture.current.moved = true;
					if (!points.current.size) gesture.current.distance = 0;
				}}
				onClick={(event) => {
					if (event.detail === 0) {
						if (scale === 1) zoom(2);
						else reset();
					} else if (gesture.current.blank && !gesture.current.moved) {
						clearTimeout(tapTimer.current);
						onClose?.();
					} else if (!desktop && !gesture.current.moved && onClose) {
						clearTimeout(tapTimer.current);
						tapTimer.current = setTimeout(() => onClose(), 220);
					}
				}}
				onDoubleClick={() => {
					clearTimeout(tapTimer.current);
					if (scale === 1) zoom(2);
					else reset();
				}}
			>
				{url ? (
					<img
						src={url}
						alt={file.name}
						draggable={false}
						onError={() => setError(true)}
						onLoad={({ currentTarget: image }) =>
							setImageSize({ url, width: image.naturalWidth, height: image.naturalHeight })
						}
						style={{
							width,
							left: offset.x,
							top: offset.y + dragY,
							transform: (() => {
								const parts: string[] = [];
								if (dragY > 0) parts.push(`scale(${Math.max(0.55, 1 - dragY / 600)})`);
								if (quarterTurns) parts.push(`rotate(${quarterTurns * 90}deg)`);
								return parts.length ? parts.join(" ") : undefined;
							})(),
						}}
					/>
				) : (
					<p role="status">{t("loading")}</p>
				)}
			</button>
		</div>
	);
}
