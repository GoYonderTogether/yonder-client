import { Crop, FlipVertical2, Pencil, Redo2, Undo2 } from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";

type Tool = "crop" | "brush";
type Aspect = "free" | "1:1" | "4:3" | "16:9";
type Handle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

type Point = { x: number; y: number };
type StrokeAction = { color: string; size: number; points: Point[] };
type CropRect = { x: number; y: number; w: number; h: number };
type EditorSnapshot = {
	rotation: number;
	fineAngle: number;
	flipX: boolean;
	aspect: Aspect;
	crop: CropRect;
	appliedCrop: CropRect;
	strokes: StrokeAction[];
};

const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };
const MIN_CROP = 0.12;
const MAX_SCALE = 4;
const MAX_HISTORY = 40;
const MIN_ANGLE = -45;
const MAX_ANGLE = 45;
const SNAP_ZERO_THRESHOLD = 1.5;
const DIAL_PX_PER_DEG = 3.2;
const DIAL_TICKS = Array.from({ length: 37 }, (_, i) => (i - 18) * 5);

const SWATCHES: { id: string; color: string; label: string }[] = [
	{ id: "white", color: "var(--color-on-media)", label: "White" },
	{ id: "ink", color: "var(--color-text-primary)", label: "Ink" },
	{ id: "danger", color: "var(--color-danger)", label: "Red" },
	{ id: "warning", color: "var(--color-warning)", label: "Amber" },
	{ id: "success", color: "var(--color-success)", label: "Green" },
	{ id: "accent", color: "var(--color-accent)", label: "Blue" },
];

const ASPECTS: { id: Exclude<Aspect, "free">; ratio: number }[] = [
	{ id: "1:1", ratio: 1 },
	{ id: "4:3", ratio: 4 / 3 },
	{ id: "16:9", ratio: 16 / 9 },
];

const EDGES: readonly Exclude<Handle, "move" | "nw" | "ne" | "sw" | "se">[] = ["n", "s", "e", "w"];
const CORNERS: readonly Exclude<Handle, "move" | "n" | "s" | "e" | "w">[] = ["nw", "ne", "sw", "se"];

function Rotate90Icon() {
	return (
		<svg
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M8.4 19.7A8.5 8.5 0 1 1 19.4 7.75" />
			<path d="M19.8 3.9 19.4 7.9 15.6 6.8" />
			<text
				x="12"
				y="15.2"
				textAnchor="middle"
				fill="currentColor"
				stroke="none"
				fontSize="8.8"
				fontWeight="700"
				fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
			>
				90
			</text>
		</svg>
	);
}

function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

function cropEquals(a: CropRect, b: CropRect) {
	return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function resolveCanvasColor(cssColor: string, el: HTMLElement | null): string {
	if (!el || !cssColor.startsWith("var(")) return cssColor;
	const varName = cssColor.slice(4, -1).trim();
	const value = getComputedStyle(el).getPropertyValue(varName).trim();
	return value || cssColor;
}

function aspectCrop(naturalRatio: number, targetRatio: number): CropRect {
	if (targetRatio > naturalRatio) {
		const h = clamp(naturalRatio / targetRatio, MIN_CROP, 1);
		return { x: 0, y: (1 - h) / 2, w: 1, h };
	}
	const w = clamp(targetRatio / naturalRatio, MIN_CROP, 1);
	return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

function adjustCrop(
	start: CropRect,
	handle: Handle,
	dx: number,
	dy: number,
	lockedRatio: number | null,
	imageRatio: number,
): CropRect {
	if (handle === "move") {
		return {
			...start,
			x: clamp(start.x + dx, 0, 1 - start.w),
			y: clamp(start.y + dy, 0, 1 - start.h),
		};
	}

	let left = start.x;
	let top = start.y;
	let right = start.x + start.w;
	let bottom = start.y + start.h;
	const hasW = handle.includes("w");
	const hasE = handle.includes("e");
	const hasN = handle.includes("n");
	const hasS = handle.includes("s");

	if (hasW) left = clamp(left + dx, 0, right - MIN_CROP);
	if (hasE) right = clamp(right + dx, left + MIN_CROP, 1);
	if (hasN) top = clamp(top + dy, 0, bottom - MIN_CROP);
	if (hasS) bottom = clamp(bottom + dy, top + MIN_CROP, 1);

	let w = right - left;
	let h = bottom - top;
	if (lockedRatio && imageRatio > 0) {
		const normRatio = lockedRatio / imageRatio;
		const isHorizontalEdge = (hasW || hasE) && !hasN && !hasS;
		const isVerticalEdge = (hasN || hasS) && !hasW && !hasE;

		if (isVerticalEdge) {
			const cx = (left + right) / 2;
			w = clamp(h * normRatio, MIN_CROP, 1);
			h = w / normRatio;
			left = clamp(cx - w / 2, 0, 1 - w);
			right = left + w;
			if (hasN) top = clamp(bottom - h, 0, 1 - h);
			else bottom = clamp(top + h, h, 1);
		} else if (isHorizontalEdge) {
			const cy = (top + bottom) / 2;
			h = clamp(w / normRatio, MIN_CROP, 1);
			w = h * normRatio;
			top = clamp(cy - h / 2, 0, 1 - h);
			bottom = top + h;
			if (hasW) left = clamp(right - w, 0, 1 - w);
			else right = clamp(left + w, w, 1);
		} else {
			const nextH = w / normRatio;
			if (nextH <= 1 && nextH >= MIN_CROP) {
				h = nextH;
			} else {
				h = clamp(h, MIN_CROP, 1);
				w = clamp(h * normRatio, MIN_CROP, 1);
			}
			if (hasW) left = clamp(right - w, 0, 1 - w);
			else right = clamp(left + w, w, 1);
			if (hasN) top = clamp(bottom - h, 0, 1 - h);
			else bottom = clamp(top + h, h, 1);
		}
		w = right - left;
		h = bottom - top;
	}
	return { x: left, y: top, w, h };
}

/**
 * Minimal, Yonder-styled photo editor with unified top-right undo/redo history:
 * - Crop (corner + edge handles, numeric aspect locks, 90° rotate, horizontal flip, -45°..+45° dial)
 * - Brush (freehand drawing with two-finger pinch-to-zoom/pan)
 */
export function PhotoEditor({
	src,
	onCancel,
	onComplete,
}: {
	src: string;
	onCancel: () => void;
	onComplete: (blob: Blob) => void;
}) {
	const { t } = useTranslation();
	const rootRef = useRef<HTMLDivElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const imageRef = useRef<HTMLImageElement | null>(null);
	const [ready, setReady] = useState(false);
	const [tool, setTool] = useState<Tool>("crop");
	const [swatchId, setSwatchId] = useState("accent");
	const [rotation, setRotation] = useState(0);
	const [fineAngle, setFineAngle] = useState(0);
	const [flipX, setFlipX] = useState(false);
	const [aspect, setAspect] = useState<Aspect>("free");
	const [crop, setCrop] = useState<CropRect>(FULL_CROP);
	const [appliedCrop, setAppliedCrop] = useState<CropRect>(FULL_CROP);
	const [strokes, setStrokes] = useState<StrokeAction[]>([]);
	const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
	const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);
	const [exporting, setExporting] = useState(false);
	const [scale, setScale] = useState(1);
	const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });

	const currentSnapshot: EditorSnapshot = {
		rotation,
		fineAngle,
		flipX,
		aspect,
		crop,
		appliedCrop,
		strokes,
	};
	const stateRef = useRef<EditorSnapshot>(currentSnapshot);
	stateRef.current = currentSnapshot;

	const scaleRef = useRef(1);
	const offsetRef = useRef<Point>({ x: 0, y: 0 });
	const activePointers = useRef(new Map<number, Point>());
	const pinchRef = useRef<{ dist: number; startScale: number; midpoint: Point; startOffset: Point } | null>(null);
	const activeStroke = useRef<{ action: StrokeAction; startSnapshot: EditorSnapshot } | null>(null);
	const cropDrag = useRef<{
		handle: Handle;
		startPoint: Point;
		startCrop: CropRect;
		startSnapshot: EditorSnapshot;
		rect: DOMRect;
	} | null>(null);
	const dialDrag = useRef<{ startX: number; startAngle: number; startSnapshot: EditorSnapshot } | null>(null);

	const pushHistory = useCallback((prev: EditorSnapshot) => {
		setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), prev]);
		setRedoStack([]);
	}, []);

	const applySnapshot = useCallback((snap: EditorSnapshot) => {
		setRotation(snap.rotation);
		setFineAngle(snap.fineAngle);
		setFlipX(snap.flipX);
		setAspect(snap.aspect);
		setCrop(snap.crop);
		setAppliedCrop(snap.appliedCrop);
		setStrokes(snap.strokes);
	}, []);

	useEffect(() => {
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = () => {
			imageRef.current = img;
			setReady(true);
		};
		img.onerror = () => {
			imageRef.current = null;
			setReady(false);
		};
		img.src = src;
		return () => {
			img.onload = null;
			img.onerror = null;
		};
	}, [src]);

	const getRotatedRatio = useCallback(() => {
		const img = imageRef.current;
		if (!img) return 1;
		const nw = img.naturalWidth || img.width || 1;
		const nh = img.naturalHeight || img.height || 1;
		return rotation % 180 !== 0 ? nh / nw : nw / nh;
	}, [rotation]);

	const renderCanvas = useCallback(
		(list: StrokeAction[], cropToApply: CropRect, extraStroke?: StrokeAction | null) => {
			const canvas = canvasRef.current;
			const img = imageRef.current;
			if (!canvas || !img) return;
			const ctx = canvas.getContext("2d");
			if (!ctx) return;

			const naturalW = img.naturalWidth || img.width || 800;
			const naturalH = img.naturalHeight || img.height || 600;
			const sideways = rotation % 180 !== 0;
			const baseW = sideways ? naturalH : naturalW;
			const baseH = sideways ? naturalW : naturalH;
			const maxDim = 1440;
			const fit = Math.min(1, maxDim / Math.max(baseW, baseH, 1));
			const rotW = Math.max(1, Math.round(baseW * fit));
			const rotH = Math.max(1, Math.round(baseH * fit));

			let fineScale = 1;
			if (fineAngle !== 0) {
				const rad = (Math.abs(fineAngle) * Math.PI) / 180;
				const cos = Math.cos(rad);
				const sin = Math.sin(rad);
				const ratio = baseW / Math.max(baseH, 1);
				fineScale = Math.max(cos + sin * ratio, cos + sin / Math.max(ratio, 0.01));
			}

			const temp = document.createElement("canvas");
			temp.width = rotW;
			temp.height = rotH;
			const tctx = temp.getContext("2d");
			if (!tctx) return;
			tctx.save();
			tctx.translate(rotW / 2, rotH / 2);
			if (flipX) tctx.scale(-1, 1);
			tctx.rotate(((rotation + fineAngle) * Math.PI) / 180);
			tctx.scale(fineScale, fineScale);
			tctx.drawImage(img, (-naturalW * fit) / 2, (-naturalH * fit) / 2, naturalW * fit, naturalH * fit);
			tctx.restore();

			const sx = Math.round(cropToApply.x * rotW);
			const sy = Math.round(cropToApply.y * rotH);
			const sw = Math.max(1, Math.round(cropToApply.w * rotW));
			const sh = Math.max(1, Math.round(cropToApply.h * rotH));
			canvas.width = sw;
			canvas.height = sh;
			ctx.clearRect(0, 0, sw, sh);
			ctx.drawImage(temp, sx, sy, sw, sh, 0, 0, sw, sh);

			const all = extraStroke ? [...list, extraStroke] : list;
			for (const action of all) {
				const first = action.points[0];
				if (!first) continue;
				ctx.save();
				ctx.strokeStyle = action.color;
				ctx.lineWidth = Math.max(3, Math.round((Math.min(sw, sh) / 180) * action.size));
				ctx.lineCap = "round";
				ctx.lineJoin = "round";
				ctx.beginPath();
				ctx.moveTo(first.x * sw, first.y * sh);
				for (let i = 1; i < action.points.length; i += 1) {
					const pt = action.points[i];
					if (pt) ctx.lineTo(pt.x * sw, pt.y * sh);
				}
				if (action.points.length === 1) ctx.lineTo(first.x * sw + 0.1, first.y * sh + 0.1);
				ctx.stroke();
				ctx.restore();
			}
		},
		[rotation, fineAngle, flipX],
	);

	useEffect(() => {
		if (ready) renderCanvas(strokes, tool === "crop" ? FULL_CROP : appliedCrop);
	}, [ready, strokes, appliedCrop, tool, renderCanvas]);

	const resetView = useCallback(() => {
		scaleRef.current = 1;
		offsetRef.current = { x: 0, y: 0 };
		setScale(1);
		setOffset({ x: 0, y: 0 });
	}, []);

	function switchTool(next: Tool) {
		if (next === tool) return;
		if (tool === "crop") setAppliedCrop(crop);
		resetView();
		setTool(next);
	}

	function toggleAspect(nextAspect: Exclude<Aspect, "free">) {
		pushHistory(stateRef.current);
		if (aspect === nextAspect) {
			setAspect("free");
			setCrop(FULL_CROP);
			return;
		}
		const def = ASPECTS.find((item) => item.id === nextAspect);
		if (!def) return;
		setAspect(nextAspect);
		setCrop(aspectCrop(getRotatedRatio(), def.ratio));
	}

	function rotate90() {
		pushHistory(stateRef.current);
		setRotation((prev) => (prev + 90) % 360);
		setCrop(FULL_CROP);
		setAppliedCrop(FULL_CROP);
		setAspect("free");
		resetView();
	}

	function toggleFlip() {
		pushHistory(stateRef.current);
		setFlipX((prev) => !prev);
	}

	function resetFineAngle() {
		if (stateRef.current.fineAngle === 0) return;
		pushHistory(stateRef.current);
		setFineAngle(0);
	}

	function undo() {
		const prev = undoStack.at(-1);
		if (!prev) return;
		setUndoStack((stack) => stack.slice(0, -1));
		setRedoStack((stack) => [stateRef.current, ...stack]);
		applySnapshot(prev);
		resetView();
	}

	function redo() {
		const next = redoStack[0];
		if (!next) return;
		setRedoStack((stack) => stack.slice(1));
		setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), stateRef.current]);
		applySnapshot(next);
		resetView();
	}

	function relativePoint(event: ReactPointerEvent<HTMLCanvasElement>): Point {
		const rect = event.currentTarget.getBoundingClientRect();
		return {
			x: clamp((event.clientX - rect.left) / Math.max(rect.width, 1), 0, 1),
			y: clamp((event.clientY - rect.top) / Math.max(rect.height, 1), 0, 1),
		};
	}

	function handleStagePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
		if (!ready || tool !== "brush") return;
		event.currentTarget.setPointerCapture?.(event.pointerId);
		const ptScreen = { x: event.clientX, y: event.clientY };
		activePointers.current.set(event.pointerId, ptScreen);

		if (activePointers.current.size >= 2) {
			activeStroke.current = null;
			renderCanvas(strokes, appliedCrop);
			const vals = [...activePointers.current.values()];
			const first = vals[0];
			const second = vals[1];
			if (first && second) {
				pinchRef.current = {
					dist: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
					startScale: scaleRef.current,
					midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
					startOffset: offsetRef.current,
				};
			}
			return;
		}

		const swatch = SWATCHES.find((item) => item.id === swatchId) ?? SWATCHES[0];
		const strokeColor = resolveCanvasColor(swatch?.color ?? "currentColor", rootRef.current);
		const action: StrokeAction = { color: strokeColor, size: 2.4, points: [relativePoint(event)] };
		activeStroke.current = { action, startSnapshot: stateRef.current };
		renderCanvas(strokes, appliedCrop, action);
	}

	function handleStagePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
		if (!ready || tool !== "brush" || !activePointers.current.has(event.pointerId)) return;
		activePointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

		if (activePointers.current.size >= 2 && pinchRef.current) {
			const vals = [...activePointers.current.values()];
			const first = vals[0];
			const second = vals[1];
			if (!first || !second) return;
			const dist = Math.hypot(second.x - first.x, second.y - first.y);
			const nextScale = clamp(pinchRef.current.startScale * (dist / pinchRef.current.dist), 1, MAX_SCALE);
			const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
			const nextOffset =
				nextScale <= 1
					? { x: 0, y: 0 }
					: {
							x: pinchRef.current.startOffset.x + (mid.x - pinchRef.current.midpoint.x),
							y: pinchRef.current.startOffset.y + (mid.y - pinchRef.current.midpoint.y),
						};
			scaleRef.current = nextScale;
			offsetRef.current = nextOffset;
			setScale(nextScale);
			setOffset(nextOffset);
			return;
		}

		if (activeStroke.current) {
			activeStroke.current.action.points.push(relativePoint(event));
			renderCanvas(strokes, appliedCrop, activeStroke.current.action);
		}
	}

	function handleStagePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
		activePointers.current.delete(event.pointerId);
		if (activePointers.current.size < 2) pinchRef.current = null;
		if (activePointers.current.size === 0 && activeStroke.current) {
			const { action, startSnapshot } = activeStroke.current;
			activeStroke.current = null;
			pushHistory(startSnapshot);
			setStrokes((prev) => [...prev, action]);
		}
	}

	function beginCropDrag(handle: Handle) {
		return (event: ReactPointerEvent<HTMLElement>) => {
			event.stopPropagation();
			const canvas = canvasRef.current;
			if (!canvas) return;
			const rect = canvas.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return;
			event.currentTarget.setPointerCapture?.(event.pointerId);
			cropDrag.current = {
				handle,
				startPoint: { x: event.clientX, y: event.clientY },
				startCrop: crop,
				startSnapshot: stateRef.current,
				rect,
			};
		};
	}

	function moveCropDrag(event: ReactPointerEvent<HTMLElement>) {
		const dragState = cropDrag.current;
		if (!dragState) return;
		event.stopPropagation();
		const dx = (event.clientX - dragState.startPoint.x) / dragState.rect.width;
		const dy = (event.clientY - dragState.startPoint.y) / dragState.rect.height;
		const locked = ASPECTS.find((item) => item.id === aspect)?.ratio ?? null;
		setCrop(adjustCrop(dragState.startCrop, dragState.handle, dx, dy, locked, getRotatedRatio()));
	}

	function endCropDrag() {
		const dragState = cropDrag.current;
		if (!dragState) return;
		cropDrag.current = null;
		if (!cropEquals(stateRef.current.crop, dragState.startSnapshot.crop)) {
			pushHistory(dragState.startSnapshot);
		}
	}

	function handleDialPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
		event.stopPropagation();
		event.currentTarget.setPointerCapture?.(event.pointerId);
		dialDrag.current = { startX: event.clientX, startAngle: fineAngle, startSnapshot: stateRef.current };
	}

	function handleDialPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
		const drag = dialDrag.current;
		if (!drag) return;
		event.stopPropagation();
		const raw = drag.startAngle - (event.clientX - drag.startX) / DIAL_PX_PER_DEG;
		const clamped = clamp(raw, MIN_ANGLE, MAX_ANGLE);
		setFineAngle(Math.abs(clamped) < SNAP_ZERO_THRESHOLD ? 0 : Math.round(clamped));
	}

	function handleDialPointerUp() {
		const drag = dialDrag.current;
		if (!drag) return;
		dialDrag.current = null;
		if (stateRef.current.fineAngle !== drag.startSnapshot.fineAngle) {
			pushHistory(drag.startSnapshot);
		}
	}

	function handleDialKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
		const prev = stateRef.current;
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			const next = clamp(prev.fineAngle - 1, MIN_ANGLE, MAX_ANGLE);
			if (next !== prev.fineAngle) {
				pushHistory(prev);
				setFineAngle(next);
			}
		} else if (event.key === "ArrowRight") {
			event.preventDefault();
			const next = clamp(prev.fineAngle + 1, MIN_ANGLE, MAX_ANGLE);
			if (next !== prev.fineAngle) {
				pushHistory(prev);
				setFineAngle(next);
			}
		} else if (event.key === "Home" || event.key === "End" || event.key === "0") {
			event.preventDefault();
			resetFineAngle();
		}
	}

	function finish() {
		const canvas = canvasRef.current;
		if (!canvas || exporting) return;
		const finalCrop = tool === "crop" ? crop : appliedCrop;
		renderCanvas(strokes, finalCrop);
		setExporting(true);
		canvas.toBlob(
			(blob) => {
				setExporting(false);
				if (blob) onComplete(blob);
			},
			"image/jpeg",
			0.92,
		);
	}

	const angleLabel = `${fineAngle > 0 ? `+${fineAngle}` : fineAngle}°`;

	return (
		<div
			ref={rootRef}
			className="photo-editor"
			role="dialog"
			aria-modal="true"
			aria-label={t("composerAttachments.editPhoto")}
		>
			<header className="photo-editor-top">
				<button type="button" className="photo-chrome-text" onClick={onCancel}>
					{t("composerAttachments.editorCancel")}
				</button>
				<div className="photo-editor-history">
					<button
						type="button"
						className="photo-chrome-icon"
						aria-label={t("composerAttachments.editorUndo")}
						disabled={!undoStack.length}
						onClick={undo}
					>
						<Undo2 size={20} strokeWidth={1.85} aria-hidden="true" />
					</button>
					<button
						type="button"
						className="photo-chrome-icon"
						aria-label={t("composerAttachments.editorRedo")}
						disabled={!redoStack.length}
						onClick={redo}
					>
						<Redo2 size={20} strokeWidth={1.85} aria-hidden="true" />
					</button>
				</div>
			</header>

			<div ref={stageRef} className="photo-editor-stage">
				<div
					className="photo-editor-canvas-wrap"
					style={
						tool === "brush" ? { transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` } : undefined
					}
				>
					<canvas
						ref={canvasRef}
						className={`photo-editor-canvas${tool === "brush" ? " is-drawing" : ""}`}
						onPointerDown={handleStagePointerDown}
						onPointerMove={handleStagePointerMove}
						onPointerUp={handleStagePointerUp}
						onPointerCancel={handleStagePointerUp}
					/>
					{tool === "crop" && ready ? (
						<>
							<div className="photo-crop-scrim-clip" aria-hidden="true">
								<div
									className="photo-crop-scrim-hole"
									style={{
										left: `${crop.x * 100}%`,
										top: `${crop.y * 100}%`,
										width: `${crop.w * 100}%`,
										height: `${crop.h * 100}%`,
									}}
								/>
							</div>
							<div
								className="photo-editor-crop-box"
								style={{
									left: `${crop.x * 100}%`,
									top: `${crop.y * 100}%`,
									width: `${crop.w * 100}%`,
									height: `${crop.h * 100}%`,
								}}
								onPointerDown={beginCropDrag("move")}
								onPointerMove={moveCropDrag}
								onPointerUp={endCropDrag}
								onPointerCancel={endCropDrag}
							>
								<span className="photo-crop-grid" aria-hidden="true" />
								{EDGES.map((edge) => (
									<button
										key={edge}
										type="button"
										aria-label={edge}
										className={`photo-crop-edge is-${edge}`}
										onPointerDown={beginCropDrag(edge)}
										onPointerMove={moveCropDrag}
										onPointerUp={endCropDrag}
										onPointerCancel={endCropDrag}
									/>
								))}
								{CORNERS.map((corner) => (
									<button
										key={corner}
										type="button"
										aria-label={corner}
										className={`photo-crop-handle is-${corner}`}
										onPointerDown={beginCropDrag(corner)}
										onPointerMove={moveCropDrag}
										onPointerUp={endCropDrag}
										onPointerCancel={endCropDrag}
									/>
								))}
							</div>
						</>
					) : null}
				</div>
			</div>

			<footer className="photo-editor-dock">
				{tool === "crop" ? (
					<>
						<div className="photo-straighten-wrap">
							<button
								type="button"
								className={`photo-straighten-readout${fineAngle !== 0 ? " is-active" : ""}`}
								aria-label={t("composerAttachments.editorStraighten")}
								onClick={resetFineAngle}
							>
								{angleLabel}
							</button>
							<div
								role="slider"
								tabIndex={0}
								data-straighten-dial
								className="photo-straighten-track"
								aria-label={t("composerAttachments.editorStraighten")}
								aria-valuemin={MIN_ANGLE}
								aria-valuemax={MAX_ANGLE}
								aria-valuenow={fineAngle}
								onPointerDown={handleDialPointerDown}
								onPointerMove={handleDialPointerMove}
								onPointerUp={handleDialPointerUp}
								onPointerCancel={handleDialPointerUp}
								onDoubleClick={resetFineAngle}
								onKeyDown={handleDialKeyDown}
							>
								<div
									className="photo-straighten-ticks"
									style={{ transform: `translateX(${-fineAngle * DIAL_PX_PER_DEG}px)` }}
									aria-hidden="true"
								>
									{DIAL_TICKS.map((deg) => (
										<span
											key={deg}
											className={`photo-straighten-tick${deg === 0 ? " is-zero" : deg % 15 === 0 ? " is-major" : ""}`}
										/>
									))}
								</div>
								<span className="photo-straighten-needle" aria-hidden="true" />
							</div>
						</div>

						<div className="photo-editor-tray is-crop">
							<div className="photo-tray-row">
								<button
									type="button"
									className="photo-chip is-icon"
									aria-label={t("composerAttachments.editorRotate")}
									title={t("composerAttachments.editorRotate")}
									onClick={rotate90}
								>
									<Rotate90Icon />
								</button>
								<button
									type="button"
									className={`photo-chip is-icon${flipX ? " is-active" : ""}`}
									aria-label={t("composerAttachments.editorFlip")}
									title={t("composerAttachments.editorFlip")}
									aria-pressed={flipX}
									onClick={toggleFlip}
								>
									{/* Vertical dashed centerline with left/right mirrored triangles matches scale(-1, 1). */}
									<FlipVertical2 size={18} strokeWidth={1.85} aria-hidden="true" />
								</button>
								<span className="photo-tray-divider" aria-hidden="true" />
								{ASPECTS.map((item) => (
									<button
										key={item.id}
										type="button"
										className={`photo-chip${aspect === item.id ? " is-active" : ""}`}
										aria-pressed={aspect === item.id}
										onClick={() => toggleAspect(item.id)}
									>
										{item.id}
									</button>
								))}
							</div>
						</div>
					</>
				) : (
					<div className="photo-editor-tray is-brush">
						{SWATCHES.map((swatch) => (
							<button
								key={swatch.id}
								type="button"
								className={`photo-color-dot${swatchId === swatch.id ? " is-active" : ""}`}
								aria-label={swatch.label}
								aria-pressed={swatchId === swatch.id}
								onClick={() => setSwatchId(swatch.id)}
							>
								<span className="photo-color-dot-fill" style={{ background: swatch.color }} aria-hidden="true" />
							</button>
						))}
					</div>
				)}

				<div className="photo-editor-bar">
					<div className="photo-editor-tools" role="tablist" aria-label={t("composerAttachments.editPhoto")}>
						<button
							type="button"
							role="tab"
							aria-selected={tool === "crop"}
							aria-label={t("composerAttachments.editorCrop")}
							title={t("composerAttachments.editorCrop")}
							className={`photo-tool-icon-btn${tool === "crop" ? " is-active" : ""}`}
							onClick={() => switchTool("crop")}
						>
							<Crop size={20} strokeWidth={1.85} aria-hidden="true" />
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={tool === "brush"}
							aria-label={t("composerAttachments.editorBrush")}
							title={t("composerAttachments.editorBrush")}
							className={`photo-tool-icon-btn${tool === "brush" ? " is-active" : ""}`}
							onClick={() => switchTool("brush")}
						>
							<Pencil size={20} strokeWidth={1.85} aria-hidden="true" />
						</button>
					</div>

					<button type="button" className="photo-primary-btn" disabled={!ready || exporting} onClick={finish}>
						{t("composerAttachments.editorDone")}
					</button>
				</div>
			</footer>
		</div>
	);
}
