import { cn } from "@yonder/ui-components";
import type { ReactNode } from "react";

/** The divider marks the pane, not the direction of navigation. */
export function WindowGlyph({ kind }: { kind: "left" | "right" | "expand" | "restore" }) {
	return (
		<svg
			viewBox="0 0 20 20"
			className="size-[var(--icon-md)]"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.45"
			aria-hidden="true"
		>
			{kind === "left" || kind === "right" ? (
				<>
					<rect x="2.5" y="3.5" width="15" height="13" rx="3" />
					<path d={kind === "left" ? "M7 3.5v13" : "M13 3.5v13"} />
				</>
			) : (
				<path d={kind === "expand" ? "M10 5h5v5M5 10v5h5" : "M11.5 3.5v5h5M3.5 11.5h5v5"} />
			)}
		</svg>
	);
}

/** Shared column header; only its empty space is a window drag region. */
export function TopBar({
	left,
	center,
	right,
	titleAlign = "center",
	headerStatusHost,
	phone = false,
}: {
	left?: ReactNode;
	center?: ReactNode;
	right?: ReactNode;
	titleAlign?: "start" | "center";
	phone?: boolean;
	headerStatusHost?: ((host: HTMLDivElement | null) => void) | undefined;
}) {
	const start = titleAlign === "start";
	const title =
		typeof center === "string" || typeof center === "number" ? <span className="truncate">{center}</span> : center;
	const titleStyle = "flex min-w-0 items-center text-h3 font-semibold text-[var(--color-text-primary)]";
	return (
		<header
			data-shell-topbar
			data-tauri-drag-region
			className="shrink-0"
			style={phone ? { paddingTop: "var(--safe-area-top, env(safe-area-inset-top))" } : undefined}
		>
			<div
				data-topbar-grid
				data-tauri-drag-region
				className={cn(
					"grid h-[var(--titlebar-height)] items-center ps-[var(--topbar-padding-start,var(--spacing-3))] pe-[var(--spacing-3)]",
					headerStatusHost && !start
						? "grid-cols-[minmax(min-content,1fr)_minmax(0,auto)_minmax(min-content,1fr)] gap-[var(--spacing-2)]"
						: start
							? "grid-cols-[minmax(0,1fr)_auto] gap-[var(--spacing-2)]"
							: "grid-cols-[minmax(var(--control-md),1fr)_minmax(0,auto)_minmax(var(--control-md),1fr)]",
				)}
			>
				<div
					data-tauri-drag-region
					className={cn("glass-actions flex min-w-0 items-center justify-start", start && "gap-[var(--spacing-2)]")}
				>
					{left}
					{start && title ? (
						<div data-tauri-drag-region className={cn(titleStyle, "flex-1 overflow-hidden")}>
							{title}
						</div>
					) : null}
				</div>
				{start ? null : (
					<div data-topbar-center data-tauri-drag-region className={cn(titleStyle, "justify-center text-center")}>
						{title}
					</div>
				)}
				<div
					data-tauri-drag-region
					className={cn(
						"glass-actions flex min-w-0 items-center justify-end",
						headerStatusHost && "gap-[var(--spacing-2)]",
					)}
				>
					{headerStatusHost ? <div ref={headerStatusHost} data-header-status /> : null}
					{right}
				</div>
			</div>
		</header>
	);
}
