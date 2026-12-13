import { botFacePaths } from "@yonder/chat-model";
import { useId } from "react";
import "./bot-motion.css";

export type BotAction = "idle" | "listening" | "typing" | "working" | "waiting" | "done";

const eyes = botFacePaths(1);

/** One persistent face and pair of hands. A new action moves them from their current pose. */
export function BotMotion({ action, overlay = false }: { action: BotAction; overlay?: boolean }) {
	const id = useId();
	const palm = `url(#${id}-palm)`;
	return (
		<svg
			className="bot-motion"
			viewBox="0 0 64 64"
			aria-hidden="true"
			data-avatar-fallback={overlay ? undefined : "true"}
			data-bot-presence={action === "idle" || action === "done" ? "idle" : "working"}
			data-bot-action={action}
		>
			<defs>
				<radialGradient id={`${id}-halo`} cx=".5" cy="1" r=".72">
					<stop stopColor="var(--bot-glow, var(--color-accent))" />
					<stop offset="1" stopColor="var(--bot-glow, var(--color-accent))" stopOpacity="0" />
				</radialGradient>
				<radialGradient id={`${id}-palm`} cx=".32" cy=".22" r=".82">
					<stop stopColor="var(--color-on-media)" />
					<stop offset="1" stopColor="var(--bot-silver)" />
				</radialGradient>
			</defs>
			<g className="bot-motion-body">
				<rect
					className="bot-motion-shell"
					width="64"
					height="64"
					rx="32"
					fill="var(--bot-shell, var(--color-avatar-bot-bg))"
				/>
				<rect className="bot-motion-halo" width="64" height="64" rx="32" fill={`url(#${id}-halo)`} />
				{/* Blink in face coordinates. The logo's lean is outside every animated transform. */}
				<g data-bot-face="1" transform={eyes.transform} fill="var(--bot-eyes, var(--color-avatar-bot-fg))">
					<g className="bot-motion-eyes">
						<path d={eyes.left} />
						<path d={eyes.right} />
					</g>
				</g>
			</g>
			<g
				className="bot-motion-prop"
				data-prop="listening"
				fill="none"
				stroke="var(--color-danger)"
				strokeLinecap="round"
				strokeWidth="3.6"
			>
				<path d="M53 19q5 6 0 12" />
				<path className="bot-motion-echo" d="M57 13q9 12 0 24" />
			</g>
			<g className="bot-motion-prop" data-prop="typing" stroke="var(--bot-edge)" strokeWidth="1.5">
				<rect
					x="15"
					y="38"
					width="34"
					height="18"
					rx="3"
					fill="color-mix(in srgb, var(--color-accent) 16%, var(--bot-silver))"
				/>
				<path d="M12 56h40l-3 4H15Z" fill="var(--color-on-media)" strokeLinejoin="round" />
				<circle cx="32" cy="47" r="3" fill="var(--bot-edge)" stroke="none" />
			</g>
			<g className="bot-motion-prop" data-prop="working">
				<rect
					x="17"
					y="37"
					width="30"
					height="24"
					rx="3"
					fill="var(--color-on-media)"
					stroke="var(--bot-edge)"
					strokeWidth="1.5"
				/>
				<path d="M23 44h18M23 50h12M23 56h8" stroke="var(--bot-edge)" strokeWidth="2.5" strokeLinecap="round" />
				<path
					className="bot-motion-scan"
					d="M20 44h24"
					stroke="var(--color-accent)"
					strokeWidth="4"
					strokeLinecap="round"
				/>
			</g>
			<g className="bot-motion-prop" data-prop="waiting">
				<g className="bot-motion-tea">
					<path
						d="M17 44h30q0 17-15 17T17 44Z"
						fill="var(--color-on-media)"
						stroke="var(--bot-edge)"
						strokeWidth="1.5"
					/>
					<ellipse
						cx="32"
						cy="44"
						rx="15"
						ry="4"
						fill="var(--color-warning)"
						stroke="var(--color-on-media)"
						strokeWidth="2"
					/>
					<path d="M27 51q6 0 5 6-5 0-5-6M32 57q0-6 7-7 0 6-7 7" fill="var(--color-success)" />
					<path
						className="bot-motion-steam"
						d="M19 40c-5-3 3-4 0-8"
						stroke="var(--color-avatar-bot-fg)"
						strokeWidth="2"
						fill="none"
						strokeLinecap="round"
					/>
				</g>
			</g>
			<g className="bot-motion-prop" data-prop="done">
				<g className="bot-motion-stars">
					<path d="M14 6q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9" fill="var(--color-warning)" />
					<path d="M49 7q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7" fill="var(--color-accent)" />
				</g>
			</g>
			<g fill={palm} stroke="var(--bot-edge)" strokeWidth="1">
				<g className="bot-motion-left">
					<circle cx="32" cy="32" r="7" />
				</g>
				<g className="bot-motion-right">
					<circle cx="32" cy="32" r="7" />
				</g>
			</g>
		</svg>
	);
}
