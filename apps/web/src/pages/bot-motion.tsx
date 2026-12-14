import { botFacePaths } from "@yonder/chat-model";
import { useId, useLayoutEffect, useRef } from "react";
import { animateBot } from "./bot-motion-engine.ts";
import "./bot-motion.css";

export type BotAction =
	| "idle"
	| "listening"
	| "typing"
	| "working"
	| "waiting"
	| "done"
	| "failed"
	| "search"
	| "organize"
	| "parallel"
	| "confirm"
	| "paused"
	| "memory"
	| "schedule";

const eyes = botFacePaths(1);

export function BotMotion({ action }: { action: BotAction }) {
	const id = useId();
	const ink = `url(#${id}-ink)`;
	const root = useRef<SVGSVGElement>(null);
	const current = useRef(action);
	const engine = useRef<ReturnType<typeof animateBot>>(undefined);
	useLayoutEffect(() => {
		current.current = action;
		engine.current?.update();
	}, [action]);
	useLayoutEffect(() => {
		if (root.current) engine.current = animateBot(root.current, () => current.current);
		return () => {
			engine.current?.dispose();
			engine.current = undefined;
		};
	}, []);
	return (
		<svg
			ref={root}
			className="bot-motion"
			viewBox="0 0 64 64"
			aria-hidden="true"
			data-avatar-fallback="true"
			data-bot-presence={
				action === "idle" || action === "done" || action === "failed" || action === "paused" || action === "confirm"
					? "idle"
					: "working"
			}
			data-bot-action={action}
		>
			<defs>
				<radialGradient id={`${id}-light`} cx=".47" cy="1.15" r=".66">
					<stop stopColor="var(--bot-glow)" />
					<stop offset="1" stopColor="var(--bot-glow)" stopOpacity="0" />
				</radialGradient>
				<linearGradient id={`${id}-ink`} gradientUnits="userSpaceOnUse" x1="0" y1="7" x2="0" y2="-7">
					<stop stopColor="var(--bot-ink)" />
					<stop offset="1" stopColor="var(--bot-highlight)" />
				</linearGradient>
			</defs>
			<circle className="bot-motion-shell" cx="32" cy="32" r="32" fill="var(--color-avatar-bot-bg)" />
			<circle data-light="" cx="32" cy="32" r="32" fill={`url(#${id}-light)`} opacity=".24" />
			<g data-gaze="">
				<g data-bot-face="1" transform={eyes.transform} fill="var(--color-avatar-bot-fg)">
					<g data-blink="">
						<path d={eyes.left} />
						<path d={eyes.right} />
					</g>
				</g>
			</g>
			<g
				data-symbol=""
				opacity="0"
				fill="none"
				stroke={ink}
				strokeWidth="2.6"
				strokeLinejoin="round"
				strokeLinecap="round"
			>
				<g data-glyph="listening" stroke="none" fill={ink}>
					<rect />
					<rect />
					<rect />
				</g>
				<path
					data-glyph="waiting"
					strokeWidth="2.3"
					d="M-4.6 -5.5H4.6C4.6 -1.5 -4.6 1.5 -4.6 5.5H4.6C4.6 1.5 -4.6 -1.5 -4.6 -5.5Z"
				/>
				<path
					data-glyph="working"
					strokeWidth="2.2"
					d="M0 -6.75Q1.35 -1.5 6.55 0Q1.35 1.5 0 6.75Q-1.35 1.5 -6.55 0Q-1.35 -1.5 0 -6.75Z"
				/>
				<path data-glyph="search" strokeWidth="2.8" d="M2.1 2.1l3.5 3.5M3.3 -1.2a4.5 4.5 0 1 1-9 0a4.5 4.5 0 1 1 9 0" />
				<g data-glyph="organize" stroke="none" fill={ink}>
					<rect />
					<rect />
					<rect />
				</g>
				<path
					data-glyph="parallel"
					d="M0 5.5V3Q0 .6-2.3-1.5L-6-5.1M-6-.8V-5.1H-1.9M0 3Q0 .6 2.3-1.5L6-5.1M6-.8V-5.1H1.9"
				/>
				<path
					data-glyph="typing"
					stroke="none"
					fill={ink}
					d="M-5.9 5.9L-4.9 1.6L1.3 -4.6L4.6 -1.3L-1.6 4.9ZM2.35 -5.65L3.1 -6.4Q3.9 -7.2 4.7 -6.4L6.4 -4.7Q7.2 -3.9 6.4 -3.1L5.65 -2.35Z"
				/>
				<path
					data-glyph="confirm"
					strokeWidth="2.4"
					d="M-2.7-5.5H2.7Q6-5.5 6-2.2V.65Q6 4 2.7 4H-.2L-3.9 6.5V3.8Q-6 3.15-6 .7V-2.2Q-6-5.5-2.7-5.5Z"
				/>
				<path
					data-glyph="memory"
					strokeWidth="2"
					d="M0-3.8Q-2.5-6-6.5-5V4.5Q-3 3.7 0 6Q3 3.7 6.5 4.5V-5Q2.5-6 0-3.8V6"
				/>
				<path data-glyph="schedule" strokeWidth="2.15" d="M-5.5-4H5.5V6H-5.5ZM-2.8-6V-3M2.8-6V-3M-5.5 0H5.5" />
				<path data-glyph="paused" strokeWidth="3.55" d="M-3.05 -4.1V4.1M3.05 -4.1V4.1" />
				<path data-glyph="failed" strokeWidth="3.35" d="M-4.1-4.1L4.1 4.1M-4.1 4.1L4.1-4.1" />
				<path
					data-glyph="done"
					fill={ink}
					stroke="none"
					d="M0 -7.9 C1.15 -2.3 2.2 -1.2 7.5 0 C2.2 1.2 1.15 2.3 0 7.9 C-1.15 2.3 -2.2 1.2 -7.5 0 C-2.2 -1.2 -1.15 -2.3 0 -7.9Z"
				/>
			</g>
		</svg>
	);
}
