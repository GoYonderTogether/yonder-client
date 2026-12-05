import { ICON_STROKE } from "@yonder/ui-tokens";
import type { ReactNode } from "react";
import { useId } from "react";
import type { TabId } from "../navigation/routes.ts";

export interface TabIconProps {
	selected: boolean;
	size: number;
	className?: string | undefined;
}

/**
 * Glyphs on a 48 × 48 canvas take the accent when current and inherit the button colour otherwise.
 * The two-layer fills use the same ink at 40% for the back layer. Details are cut out with a mask
 * so the translucent dock shows through. `nudge` centres the drawing on the canvas.
 * The size is computed here instead of leaning on CSS `zoom`, which WebKit does not apply to masks.
 */
function TabGlyph({
	selected,
	size,
	className,
	nudge,
	back,
	front,
	holes,
	outline,
}: TabIconProps & {
	nudge: [number, number];
	back: ReactNode;
	front: ReactNode;
	holes?: ReactNode;
	outline: ReactNode;
}) {
	const mask = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const box = `calc(${size}px * var(--ui-scale, 1))`;
	return (
		<svg
			viewBox="0 0 48 48"
			aria-hidden="true"
			className={className}
			style={{ zoom: 1, width: box, height: box, flexShrink: 0, color: selected ? "var(--color-accent)" : undefined }}
			data-selected={selected || undefined}
		>
			<g transform={`translate(${nudge[0]} ${nudge[1]})`}>
				{selected ? (
					<>
						<mask id={mask} maskUnits="userSpaceOnUse" x="-8" y="-8" width="64" height="64">
							<rect x="-8" y="-8" width="64" height="64" fill="white" />
							<g fill="black" stroke="black" strokeWidth={0}>
								{holes}
							</g>
						</mask>
						<g data-tab-ink="solid" mask={`url(#${mask})`} fill="currentColor">
							<g opacity={0.4}>{back}</g>
							{front}
						</g>
					</>
				) : (
					<g
						data-tab-ink="outline"
						fill="none"
						stroke="currentColor"
						strokeWidth={ICON_STROKE.normal * 2}
						strokeLinecap="round"
						strokeLinejoin="round"
					>
						{outline}
					</g>
				)}
			</g>
		</svg>
	);
}

function AiIcon(props: TabIconProps) {
	const front = (
		<path d="M13 6H27A9 9 0 0 1 36 15V23A9 9 0 0 1 27 32H21L12 40V31.6A9 9 0 0 1 4 23V15A9 9 0 0 1 13 6Z" />
	);
	const sparkle = <path d="M20 12Q21.4 18.6 28 20Q21.4 21.4 20 28Q18.6 21.4 12 20Q18.6 18.6 20 12Z" />;
	return (
		<TabGlyph
			{...props}
			nudge={[-0.5, 1]}
			back={<rect x="22" y="17" width="23" height="19" rx="8" />}
			front={front}
			holes={sparkle}
			outline={
				<>
					<path d="M36 17H37A8 8 0 0 1 45 25V28A8 8 0 0 1 37 36H30A8 8 0 0 1 23.1 32" />
					{front}
					<g fill="currentColor" stroke="none">
						{sparkle}
					</g>
				</>
			}
		/>
	);
}

function IdeasIcon(props: TabIconProps) {
	// Keep the bulb's cap and base identical in both states so selection never shifts it.
	const bulb = <path d="M24 4a15 15 0 0 1 9 27v2H15v-2A15 15 0 0 1 24 4Z" />;
	const base = <rect x="16" y="37" width="16" height="6" rx="3" />;
	const filament = (
		<path d="M20 22L24 27L28 22" fill="none" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
	);
	return (
		<TabGlyph
			{...props}
			nudge={[0, 0.5]}
			back={base}
			front={bulb}
			holes={filament}
			outline={
				<>
					{bulb}
					{base}
					<path d="M20 22L24 27L28 22" />
				</>
			}
		/>
	);
}

function TasksIcon(props: TabIconProps) {
	const clip = <rect x="13" y="3" width="16" height="12" rx="5" />;
	const checklist = (
		<>
			<path d="M12.5 24l2.8 2.8 5-5.6" fill="none" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
			<rect x="24" y="23" width="8" height="3.2" rx="1.6" />
			<circle cx="15.5" cy="35" r="2.6" />
			<rect x="24" y="33.4" width="8" height="3.2" rx="1.6" />
		</>
	);
	return (
		<TabGlyph
			{...props}
			nudge={[0, 0.5]}
			back={<rect x="14" y="6" width="28" height="34" rx="8" />}
			front={
				<>
					<rect x="6" y="10" width="30" height="34" rx="8" />
					{clip}
				</>
			}
			holes={
				<>
					<g fill="none" strokeWidth={3}>
						{clip}
					</g>
					{checklist}
				</>
			}
			outline={
				<>
					<path d="M28.6 6H34A8 8 0 0 1 42 14V32A8 8 0 0 1 35 39.9" />
					<path d="M13 10A8 8 0 0 0 6 18V36A8 8 0 0 0 14 44H28A8 8 0 0 0 36 36V18A8 8 0 0 0 29 10" />
					{clip}
					<g fill="currentColor" strokeWidth={0}>
						{checklist}
					</g>
				</>
			}
		/>
	);
}

function MemoryIcon(props: TabIconProps) {
	const cloud = <path d="M16 38A9 9 0 0 1 14.4 20.2A11 11 0 0 1 35.6 18.4A10 10 0 0 1 34 38Z" />;
	const outerSparkle = <path d="M40 5Q41.2 9.8 46 11Q41.2 12.2 40 17Q38.8 12.2 34 11Q38.8 9.8 40 5Z" />;
	const innerSparkles = (
		<>
			<path d="M25 17Q26.4 23.6 33 25Q26.4 26.4 25 33Q23.6 26.4 17 25Q23.6 23.6 25 17Z" />
			<path d="M13.5 28Q14.1 30.4 16.5 31Q14.1 31.6 13.5 34Q12.9 31.6 10.5 31Q12.9 30.4 13.5 28Z" />
		</>
	);
	return (
		<TabGlyph
			{...props}
			nudge={[-2.625, 2.5]}
			back={outerSparkle}
			front={cloud}
			holes={innerSparkles}
			outline={
				<>
					{cloud}
					<g fill="currentColor" stroke="none">
						{outerSparkle}
						{innerSparkles}
					</g>
				</>
			}
		/>
	);
}

function PeopleIcon(props: TabIconProps) {
	const shoulders = <path d="M4 41A15 15 0 0 1 34 41Z" />;
	return (
		<TabGlyph
			{...props}
			nudge={[-1, -0.25]}
			back={
				<>
					<circle cx="35" cy="17" r="6" />
					<path d="M24 38A11 11 0 0 1 46 38Z" />
				</>
			}
			front={
				<>
					<circle cx="19" cy="15" r="7.5" />
					{shoulders}
				</>
			}
			outline={
				<>
					<circle cx="36" cy="17" r="5" />
					<path d="M28.3 29.3A10.5 10.5 0 0 1 45.5 38H33.7" />
					<circle cx="19" cy="14.5" r="6.5" />
					{shoulders}
				</>
			}
		/>
	);
}

/** One icon per tab, shared by the mobile dock and the desktop rail. */
export const TAB_ICONS: Record<TabId, (props: TabIconProps) => ReactNode> = {
	ai: AiIcon,
	memory: MemoryIcon,
	ideas: IdeasIcon,
	tasks: TasksIcon,
	people: PeopleIcon,
};
