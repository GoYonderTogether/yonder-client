import { useEffect, useState } from "react";

const MAP_WIDTH = 192;
const MAP_HEIGHT = 96;

/**
 * A convex-bezel displacement map for a stadium-shaped lens. R/G encode the inward edge normal scaled
 * by a squircle refraction profile, so `feDisplacementMap` bends the backdrop most at the rim and not at
 * all in the middle: the "lifted glass" look of iOS 26's selection lens.
 */
function buildLensMap(): string | null {
	if (typeof document === "undefined") return null;
	const canvas = document.createElement("canvas");
	canvas.width = MAP_WIDTH;
	canvas.height = MAP_HEIGHT;
	const context = canvas.getContext("2d");
	if (!context) return null;
	const image = context.createImageData(MAP_WIDTH, MAP_HEIGHT);
	const radius = MAP_HEIGHT / 2;
	const bezel = radius * 0.62;
	for (let y = 0; y < MAP_HEIGHT; y++) {
		for (let x = 0; x < MAP_WIDTH; x++) {
			const spineX = Math.min(Math.max(x + 0.5, radius), MAP_WIDTH - radius);
			const dx = x + 0.5 - spineX;
			const dy = y + 0.5 - radius;
			const distance = Math.hypot(dx, dy);
			const edge = radius - distance;
			let r = 128;
			let g = 128;
			if (edge >= 0 && edge < bezel && distance > 0.0001) {
				const t = 1 - edge / bezel;
				const strength = 1 - Math.sqrt(Math.max(0, 1 - t * t));
				r = Math.round(128 - (dx / distance) * strength * 127);
				g = Math.round(128 - (dy / distance) * strength * 127);
			}
			const offset = (y * MAP_WIDTH + x) * 4;
			image.data[offset] = r;
			image.data[offset + 1] = g;
			image.data[offset + 2] = 128;
			image.data[offset + 3] = 255;
		}
	}
	context.putImageData(image, 0, 0);
	return canvas.toDataURL("image/png");
}

/**
 * Chromium/Android only (`html[data-engine="chromium"]` gates the CSS that uses these): `backdrop-filter:
 * url(#…)` is not supported by WebKit, which keeps its blur/saturate path and the magnified lens content.
 *
 * - `yonder-glass-refract`: a very soft wobble for the resting pill.
 * - `yonder-lens-refract`: rim refraction for the pressed selection lens.
 */
export function LiquidGlassSvgDefs() {
	const [lensMap, setLensMap] = useState<string | null>(null);
	useEffect(() => setLensMap(buildLensMap()), []);
	return (
		<svg
			aria-hidden="true"
			width="0"
			height="0"
			style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}
		>
			<defs>
				<filter id="yonder-glass-refract" x="-5%" y="-10%" width="110%" height="120%" colorInterpolationFilters="sRGB">
					<feTurbulence type="fractalNoise" baseFrequency="0.012 0.028" numOctaves="2" seed="7" result="noise" />
					<feGaussianBlur in="noise" stdDeviation="1.6" result="softNoise" />
					<feDisplacementMap in="SourceGraphic" in2="softNoise" scale="12" xChannelSelector="R" yChannelSelector="G" />
				</filter>
				{lensMap ? (
					<filter id="yonder-lens-refract" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
						<feImage href={lensMap} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
						<feDisplacementMap in="SourceGraphic" in2="map" scale="46" xChannelSelector="R" yChannelSelector="G" />
					</filter>
				) : null}
			</defs>
		</svg>
	);
}
