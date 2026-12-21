import { Snowflake } from "lucide-react";
import type { DayPart } from "./timeline-types.ts";

export type Sky = "dawn" | "day" | "dusk" | "night";

export function SkyIcon({ sky, snow }: { sky: Sky | DayPart; snow?: boolean }) {
	if (snow) return <Snowflake className="tl-sky" data-part="snow" aria-hidden color="var(--color-accent-text)" />;
	const night = sky === "night" || sky === "evening" || sky === "predawn";
	const horizon = sky === "dawn" || sky === "dusk";
	const ray = (
		<path
			stroke="var(--color-bot-star)"
			strokeWidth="1.9"
			d="M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42"
		/>
	);
	return (
		<svg
			className="tl-sky"
			data-part={sky}
			aria-hidden
			width="22"
			height="22"
			viewBox="0 0 24 24"
			stroke="none"
			strokeLinecap="round"
			fill="none"
		>
			{night ? (
				<>
					<g>
						<path
							fill="color-mix(in srgb,var(--color-avatar-4-fg) 45%,var(--color-accent))"
							d="M10.1 2.9A9.45 9.45 0 1 0 21 14.4 8.62 8.62 0 0 1 10.1 2.9Z"
						/>
						<path
							fill="color-mix(in srgb,color-mix(in srgb,var(--color-avatar-4-fg) 45%,var(--color-accent)) 65%, white)"
							d="M10.1 2.9A9.4 9.4 0 0 0 3.6 16 11.5 11.5 0 0 0 19 14.8 8.65 8.65 0 0 1 10.1 2.9Z"
						/>
					</g>
					<path
						fill="var(--color-bot-star)"
						d="M16.6 1.7Q17.2 5.4 20.8 6.2 17.2 6.8 16.6 10.6 15.8 6.8 12.3 6.2 15.8 5.4 16.6 1.7Z"
					/>
				</>
			) : horizon ? (
				<>
					<g>
						<path
							fill={sky === "dawn" ? "var(--color-bot-star)" : "var(--color-danger)"}
							d="M5.6 14a6.4 6.4 0 0 1 12.8 0Z"
						/>
						<path
							stroke="var(--color-bot-star)"
							strokeWidth="1.8"
							d="M12 3v2M4.4 6.2l1.5 1.5M19.6 6.2l-1.5 1.5M2 12h1.6M20.4 12H22"
						/>
					</g>
					<path stroke="var(--color-warning)" strokeWidth="1.9" d="M2.5 16.5h19M7 20h10" />
				</>
			) : (
				<>
					<g>{ray}</g>
					<circle cx="12" cy="12" r="5.9" fill="var(--color-bot-star)" />
					<circle cx="11.5" cy="11.2" r="5" fill="color-mix(in srgb,var(--color-bot-star) 72%, white)" />
					{sky === "morning" ? (
						<path
							stroke="var(--color-avatar-1-fg)"
							strokeWidth=".5"
							fill="var(--color-avatar-1-bg)"
							d="M8.2 21a3.6 3.6 0 0 1-.5-7.16 5.45 5.45 0 0 1 10.46-.39 3.78 3.78 0 0 1 .27 7.55Z"
						/>
					) : null}
				</>
			)}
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
