import type { DayPart } from "./timeline-types.ts";

export type Sky = "dawn" | "day" | "dusk" | "night";

/** Small clock cues, independent of the day's weather. Before dawn the moon meets the horizon. */
export function SkyIcon({ sky }: { sky: Sky | DayPart }) {
	const moon = sky === "predawn" || sky === "night" || sky === "evening";
	const low = sky === "dawn" || sky === "dusk";
	return (
		<svg
			className="tl-sky"
			data-part={sky}
			aria-hidden
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="currentColor"
			strokeLinecap="round"
			strokeWidth="2"
		>
			<g>
				{moon ? (
					sky === "predawn" ? (
						<>
							<path d="M13 2a7 7 0 1 0 6 9 7.5 7.5 0 0 1-6-9Z" />
							<path stroke="currentColor" d="M3 18h18M8 21h8" />
						</>
					) : (
						<>
							<path d="M10 2a10 10 0 1 0 12 12A10 10 0 0 1 10 2Z" />
							{sky === "evening" ? <circle cx="17" cy="7" r="3" fill="var(--color-bot-star)" /> : null}
						</>
					)
				) : low ? (
					<>
						<path d="M5 14a7 7 0 0 1 14 0Z" />
						<path stroke="currentColor" d="M12 2v2M4 6l1.5 1.5M20 6l-1.5 1.5M2 17h20M7 21h10" />
					</>
				) : (
					<>
						<circle cx="12" cy="12" r="6" />
						<path
							stroke="currentColor"
							d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"
						/>
					</>
				)}
			</g>
		</svg>
	);
}

/** The watermark behind a whole card: a big, plain shape for the sky, kept faint by CSS so it never fights the text. */
export function SkyMark({ sky }: { sky: Sky }) {
	return (
		<svg className="tl-mark" viewBox="0 0 160 100" fill="currentColor" aria-hidden>
			{sky === "day" ? (
				<>
					<circle cx="112" cy="42" r="24" />
					<circle cx="112" cy="42" r="40" fillOpacity="0.35" />
					<circle cx="112" cy="42" r="58" fillOpacity="0.15" />
				</>
			) : null}
			{sky === "night" ? (
				<>
					<path d="M126 14a34 34 0 1 0 22 56 28 28 0 0 1-22-56z" />
					<circle cx="84" cy="24" r="2" />
					<circle cx="70" cy="52" r="1.5" />
					<circle cx="98" cy="62" r="1.5" />
					<circle cx="56" cy="30" r="1.5" />
				</>
			) : null}
			{sky === "dawn" || sky === "dusk" ? (
				<>
					<path d="M90 70a22 22 0 0 1 44 0z" />
					<path d="M76 70a36 36 0 0 1 72 0z" fillOpacity="0.3" />
					<path d="M60 70a52 52 0 0 1 104 0z" fillOpacity="0.12" />
					<path d="M0 100V78q30-8 60-3t60-2 40 3v24z" fillOpacity="0.5" />
				</>
			) : null}
		</svg>
	);
}
