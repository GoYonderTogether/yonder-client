import { useId } from "react";

function detNoise(seed: number, x: number): number {
	const s = Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453123;
	return (s - Math.floor(s)) * 2 - 1;
}

function buildRidgePath(
	width: number,
	height: number,
	baseY: number,
	amp: number,
	seed: number,
	steps: number,
	jag: number,
): string {
	const parts: string[] = [`M 0 ${height.toFixed(1)}`];
	for (let i = 0; i <= steps; i += 1) {
		const t = i / steps;
		const x = t * width;
		const f1 = Math.sin(t * Math.PI * (2.1 + seed * 0.27) + seed * 1.31) * 0.46;
		const f2 = Math.sin(t * Math.PI * (5.3 + seed * 0.61) + seed * 2.47) * 0.24;
		const f3 = Math.cos(t * Math.PI * (11.7 + seed * 0.43) + seed * 0.89) * 0.13;
		const f4 = Math.sin(t * Math.PI * (23.9 + seed * 0.19) + seed * 3.71) * 0.06;
		const micro = detNoise(seed, i * 1.37) * jag;
		const sharp = Math.abs(Math.sin(t * Math.PI * (3.4 + seed * 0.35) + seed * 0.7)) * 0.18;
		const y = baseY - (f1 + f2 + f3 + f4 + sharp) * amp + micro;
		parts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
	}
	parts.push(`L ${width.toFixed(1)} ${height.toFixed(1)} Z`);
	return parts.join(" ");
}

function buildPineSilhouettes(width: number, height: number, ridgeBaseY: number): string {
	const paths: string[] = [];
	const treeCount = 46;
	for (let i = 0; i < treeCount; i += 1) {
		const r1 = (detNoise(91, i * 2.13) + 1) * 0.5;
		const r2 = (detNoise(47, i * 3.71) + 1) * 0.5;
		const r3 = (detNoise(19, i * 1.91) + 1) * 0.5;
		const t = (i + (r1 - 0.5) * 0.7) / treeCount;
		const x = Math.max(-4, Math.min(width + 4, t * width));
		const groundSlope =
			ridgeBaseY +
			Math.sin(t * Math.PI * 2.4 + 0.6) * 14 +
			Math.cos(t * Math.PI * 5.1 + 1.2) * 5 +
			(t > 0.62 ? (t - 0.62) * 28 : 0) -
			(t < 0.28 ? (0.28 - t) * 22 : 0);
		const edgeBoost = t < 0.2 || t > 0.8 ? 1.22 : 0.82;
		const treeH = (20 + r2 * 26) * edgeBoost;
		const halfW = (4.8 + r3 * 4.4) * (treeH / 32);
		const topY = groundSlope - treeH;
		const y1 = topY + treeH * 0.34;
		const y2 = topY + treeH * 0.62;
		const y3 = groundSlope + 12;
		paths.push(
			`M ${x.toFixed(1)} ${topY.toFixed(1)} ` +
				`L ${(x - halfW * 0.52).toFixed(1)} ${y1.toFixed(1)} ` +
				`L ${(x - halfW * 0.22).toFixed(1)} ${(y1 - 1.5).toFixed(1)} ` +
				`L ${(x - halfW * 0.78).toFixed(1)} ${y2.toFixed(1)} ` +
				`L ${(x - halfW * 0.34).toFixed(1)} ${(y2 - 1.8).toFixed(1)} ` +
				`L ${(x - halfW).toFixed(1)} ${y3.toFixed(1)} ` +
				`L ${(x + halfW).toFixed(1)} ${y3.toFixed(1)} ` +
				`L ${(x + halfW * 0.34).toFixed(1)} ${(y2 - 1.8).toFixed(1)} ` +
				`L ${(x + halfW * 0.78).toFixed(1)} ${y2.toFixed(1)} ` +
				`L ${(x + halfW * 0.22).toFixed(1)} ${(y1 - 1.5).toFixed(1)} ` +
				`L ${(x + halfW * 0.52).toFixed(1)} ${y1.toFixed(1)} Z`,
		);
	}
	paths.push(
		`M 0 ${(height + 2).toFixed(1)} L 0 ${(ridgeBaseY + 18).toFixed(1)} Q ${(width * 0.5).toFixed(1)} ${(ridgeBaseY + 8).toFixed(1)} ${width.toFixed(1)} ${(ridgeBaseY + 24).toFixed(1)} L ${width.toFixed(1)} ${(height + 2).toFixed(1)} Z`,
	);
	return paths.join(" ");
}

const RIDGE_LAYERS = [
	{ baseY: 118, amp: 38, seed: 1.7, steps: 96, jag: 2.2, cls: "ar-m1" },
	{ baseY: 146, amp: 34, seed: 4.3, steps: 108, jag: 2.6, cls: "ar-m2" },
	{ baseY: 178, amp: 31, seed: 7.9, steps: 116, jag: 2.9, cls: "ar-m3" },
	{ baseY: 210, amp: 27, seed: 11.2, steps: 120, jag: 3.1, cls: "ar-m4" },
	{ baseY: 242, amp: 22, seed: 15.6, steps: 124, jag: 2.8, cls: "ar-m5" },
] as const;

const COMPUTED_RIDGES = RIDGE_LAYERS.map((layer) => ({
	cls: layer.cls,
	d: buildRidgePath(640, 320, layer.baseY, layer.amp, layer.seed, layer.steps, layer.jag),
}));

const COMPUTED_PINES = buildPineSilhouettes(640, 320, 268);

export function MountainArtwork({ className }: { className?: string | undefined }) {
	const rawId = useId();
	const skyId = `ar-sky-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
	return (
		<svg
			className={className ? `ar-art ${className}` : "ar-art"}
			viewBox="0 0 640 320"
			preserveAspectRatio={className === "ar-away-art" ? "xMaxYMid slice" : "xMidYMid slice"}
			aria-hidden="true"
			focusable="false"
		>
			<defs>
				<linearGradient id={skyId} x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" className="ar-sky-top" />
					<stop offset="100%" className="ar-sky-bot" />
				</linearGradient>
			</defs>
			<rect x="0" y="0" width="640" height="320" fill={`url(#${skyId})`} />
			<circle cx="518" cy="74" r="36" fill="var(--color-recap-accent)" />
			{COMPUTED_RIDGES.map((ridge) => (
				<path key={ridge.cls} d={ridge.d} className={ridge.cls} />
			))}
			<path d={COMPUTED_PINES} className="ar-pines" />
		</svg>
	);
}

export function PhotoCoverArrow() {
	return (
		<svg className="ar-cover-arrow" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
			<path
				d="M4.5 10H15.5M11 5.5L15.5 10L11 14.5"
				stroke="currentColor"
				strokeWidth="1.6"
				strokeLinecap="square"
				strokeLinejoin="miter"
			/>
		</svg>
	);
}

export function PhotoAlbumGlyph() {
	return (
		<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-coral)"
				opacity="0.9"
				transform="rotate(0 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-orange)"
				opacity="0.9"
				transform="rotate(45 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-gold)"
				opacity="0.9"
				transform="rotate(90 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-green)"
				opacity="0.9"
				transform="rotate(135 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-cyan)"
				opacity="0.9"
				transform="rotate(180 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-blue)"
				opacity="0.9"
				transform="rotate(225 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-violet)"
				opacity="0.85"
				transform="rotate(270 12 12)"
			/>
			<ellipse
				cx="12"
				cy="6.5"
				rx="2.3"
				ry="4.2"
				fill="var(--color-photo-petal-pink)"
				opacity="0.9"
				transform="rotate(315 12 12)"
			/>
		</svg>
	);
}
