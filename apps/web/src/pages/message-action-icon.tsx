import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import type { ReactNode } from "react";

const thumb = (
	<>
		<rect x="8" y="21" width="7" height="16" rx="2.5" />
		<path d="M15 22l7.7-11.3a3.6 3.6 0 0 1 6.5 2.3l-.8 8h7.3a4 4 0 0 1 3.9 4.8l-1.8 8.1A4.1 4.1 0 0 1 33.9 37H21l-6-3" />
	</>
);

/** Compact line icons with a consistent quiet weight at the menu's small size. */
const glyphs = {
	copy: (
		<>
			<path d="M15 33h-2a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5h15a5 5 0 0 1 5 5v2" />
			<rect x="15" y="15" width="25" height="25" rx="5" />
		</>
	),
	quote: (
		<>
			<path d="M40 22.5C40 30 33.1 36 24.6 36h-2l-7.7 4v-6.1C10.8 31.4 8 27.3 8 22.5 8 15 15 9 24 9s16 6 16 13.5Z" />
			<path d="M19 18c-2.1 1.3-3 3-3 5.1V26h4v-4h-3.8M31 18c-2.1 1.3-3 3-3 5.1V26h4v-4h-3.8" />
		</>
	),
	forward: (
		<>
			<path d="M20 12h-6a5 5 0 0 0-5 5v17a5 5 0 0 0 5 5h19a5 5 0 0 0 5-5v-6" />
			<path d="M19 28c1.3-7.5 5.5-12 13.5-12H41m-7-7 7 7-7 7" />
		</>
	),
	select: (
		<>
			<circle cx="24" cy="24" r="16" />
			<path d="m16.8 24.5 4.9 5 9.5-10.1" />
		</>
	),
	more: (
		<>
			<path d="M10 24h.7m13 0h.7m13 0h.7" strokeWidth={ICON_STROKE.selected * 2} />
		</>
	),
	like: thumb,
	dislike: <g transform="rotate(180 24 24)">{thumb}</g>,
	recall: <path d="m16 11-8 8 8 8M8 19h20a10 10 0 1 1 0 20h-9" />,
	delete: (
		<>
			<path d="M9 13h30m-21 0V9h12v4M12 17l1.8 19.2a4.1 4.1 0 0 0 4.1 3.8h12.2a4.1 4.1 0 0 0 4.1-3.8L36 17M20 21v12m8-12v12" />
		</>
	),
	download: (
		<>
			<path d="M24 8v20m-6.5-6.5L24 28l6.5-6.5" />
			<path d="M9 28v6a5 5 0 0 0 5 5h20a5 5 0 0 0 5-5v-6" />
		</>
	),
	profile: (
		<>
			<circle cx="24" cy="16" r="7" />
			<path d="M9 38v-1a9 9 0 0 1 9-9h12a9 9 0 0 1 9 9v1" />
		</>
	),
	mention: (
		<>
			<circle cx="23" cy="24" r="5.5" />
			<path d="M28.5 18.5V28a4 4 0 0 0 8 0v-4a13.5 13.5 0 1 0-4.5 10.1" />
		</>
	),
	pause: (
		<>
			<rect x="12" y="10" width="8" height="28" rx="3" />
			<rect x="28" y="10" width="8" height="28" rx="3" />
		</>
	),
	stop: <rect x="10" y="10" width="28" height="28" rx="6" />,
	check: <path d="m12 24 8 8 16-17" />,
} satisfies Record<string, ReactNode>;

export type MessageActionIconName = keyof typeof glyphs;

export function MessageActionIcon({
	name,
	size = ICON_SIZE.sm,
	className,
}: {
	name: MessageActionIconName;
	size?: number;
	className?: string;
}) {
	return (
		<svg
			viewBox="0 0 48 48"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			strokeWidth={ICON_STROKE.normal * 1.8}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			className={className}
			data-message-action-icon={name}
		>
			{glyphs[name]}
		</svg>
	);
}
