import type { ThemeChoice } from "@yonder/ui-tokens";
import { useId } from "react";

function PreviewScene() {
	return (
		<>
			<rect x="0" y="0" width="88" height="66" fill="var(--color-bg-chrome)" />
			<rect x="8" y="8" width="72" height="50" rx="4" fill="var(--color-bg-base)" />
			<path d="M12 8H22V58H12A4 4 0 0 1 8 54V12A4 4 0 0 1 12 8Z" fill="var(--color-bg-active)" />
			<path
				d="M12.2 13.5L15 17.2M17.8 13.5L15 17.2M15 17.2V20.5"
				fill="none"
				stroke="var(--color-text-tertiary)"
				strokeWidth="1.4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<rect x="56" y="14" width="20" height="3" rx="1.5" fill="var(--color-accent)" />
			<rect x="26" y="21" width="38" height="2.6" rx="1.3" fill="var(--color-bg-active)" />
			<rect x="26" y="26" width="32" height="2.6" rx="1.3" fill="var(--color-bg-active)" />
			<rect x="26" y="31" width="22" height="2.6" rx="1.3" fill="var(--color-bg-active)" />
			<rect x="46" y="37" width="30" height="2.6" rx="1.3" fill="var(--color-accent)" />
			<rect x="56" y="42" width="20" height="2.6" rx="1.3" fill="var(--color-accent)" />
			<rect x="26" y="48.5" width="50" height="6" rx="3" fill="none" stroke="var(--color-border)" strokeWidth="0.75" />
			<circle cx="73" cy="51.5" r="1.6" fill="var(--color-accent)" />
		</>
	);
}

export function ThemePreview({ choice }: { choice: ThemeChoice }) {
	const clipId = useId();
	return (
		<svg aria-hidden="true" viewBox="0 0 88 66" width="100%" height="100%" className="block">
			<g data-theme={choice === "system" ? "light" : choice}>
				<PreviewScene />
			</g>
			{choice === "system" && (
				<>
					<clipPath id={clipId}>
						<rect x="44" y="0" width="44" height="66" />
					</clipPath>
					<g data-theme="dark" clipPath={`url(#${clipId})`}>
						<PreviewScene />
					</g>
				</>
			)}
		</svg>
	);
}
