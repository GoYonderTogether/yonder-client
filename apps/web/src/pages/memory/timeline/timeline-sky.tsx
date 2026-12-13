import { CloudMoon, CloudSun, type LucideIcon, Moon, MoonStar, Sun, SunMedium, Sunrise, Sunset } from "lucide-react";
import type { DayPart } from "./timeline-types.ts";

export type Sky = "dawn" | "day" | "dusk" | "night";

export const partIcons = {
	predawn: MoonStar,
	dawn: Sunrise,
	morning: CloudSun,
	noon: Sun,
	afternoon: SunMedium,
	dusk: Sunset,
	evening: CloudMoon,
	night: Moon,
} satisfies Record<DayPart, LucideIcon>;

export function SkyIcon({ sky }: { sky: Sky | DayPart }) {
	const Icon = partIcons[sky === "day" ? "noon" : sky];
	return <Icon aria-hidden className="size-[var(--icon-sm)] shrink-0" />;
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
