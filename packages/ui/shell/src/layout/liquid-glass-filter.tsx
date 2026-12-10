/**
 * Snell's-law convex-lens SVG displacement filter for Chromium/Android WebViews.
 * Chromium supports `backdrop-filter: url(#yonder-glass-refract)` on the GPU, producing genuine
 * optical edge bending around the floating glass pill. On WebKit/Safari this is intentionally
 * unused via `html[data-engine="chromium"]` so WebKit keeps its clean blur/saturate path.
 */
export function LiquidGlassSvgDefs() {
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
			</defs>
		</svg>
	);
}
