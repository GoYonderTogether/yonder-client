import { cn } from "@yonder/ui-components";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { SettingsHintContext, useShellChrome } from "./shell-context.tsx";
import { TopBar } from "./top-bar.tsx";
import { useChromeSize } from "./use-chrome-size.ts";

export const workspaceCardInset = "p-[var(--spacing-2)]";
export const workspaceCardSurface =
	"overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-base)] shadow-[var(--shadow-xs)]";

/** Shared list and detail wrappers. The shell supplies the leading navigation control. */
export function ListFrame({
	edgeFade = false,
	title,
	leading,
	afterTopBar,
	action,
	standaloneAction = false,
	fullWidthOnPhone = false,
	scrollKey: section,
	children,
}: {
	/** Float a primary navigation bar over its own scroll view. */
	edgeFade?: boolean;
	title?: ReactNode;
	/** Available on list roots when the shell has no navigation control. */
	leading?: ReactNode;
	/** A full-width section switcher for a first-level list; never shown in detail headers. */
	afterTopBar?: ReactNode;
	action?: ReactNode;
	standaloneAction?: boolean;
	fullWidthOnPhone?: boolean;
	/** Keep a segment's position separate from other lists in the same tab. */
	scrollKey?: string;
	children: ReactNode;
}) {
	const { mode, left, right: shellRight, detailAction, meOpen, scroll, headerStatusHost } = useShellChrome();
	const scrollRef = useRef<HTMLDivElement>(null);
	const scrollKey = section && scroll ? `${scroll.key}/${section}` : scroll?.key;
	const positions = scroll?.positions;
	useLayoutEffect(() => {
		if (scrollRef.current && positions && scrollKey) {
			scrollRef.current.scrollTop = positions.current[scrollKey] ?? 0;
		}
	}, [positions, scrollKey]);
	const phone = mode === "mobile";
	const header = useChromeSize("--frame-header-height", !standaloneAction, undefined, edgeFade);
	const centered = phone || (title && typeof title !== "string");
	const heading =
		typeof title === "string" ? (
			<h1 className="truncate text-h3 font-semibold text-[var(--color-text-primary)]">{title}</h1>
		) : (
			title
		);
	return (
		<div data-shell-frame className="relative flex min-h-0 flex-1 flex-col">
			{standaloneAction ? (
				<div className="glass-actions flex shrink-0 justify-end px-[var(--spacing-4)] pt-[calc(var(--safe-area-top,env(safe-area-inset-top))+var(--spacing-3))] pb-[var(--spacing-3)]">
					{shellRight ?? action}
					{detailAction}
				</div>
			) : (
				<div ref={header} data-frame-header data-edge-fade={edgeFade || undefined} className="shrink-0">
					<TopBar
						headerStatusHost={headerStatusHost}
						left={
							meOpen || centered ? (
								(left ?? leading)
							) : (
								<div className="flex min-w-0 items-center gap-[var(--spacing-3)]">
									{left}
									{heading}
								</div>
							)
						}
						center={meOpen ? title : centered ? heading : null}
						right={
							<div className="flex items-center gap-[var(--spacing-2)]">
								{shellRight ?? action}
								{detailAction}
							</div>
						}
						titleAlign={phone && !meOpen && !title ? "start" : "center"}
						phone={phone}
					/>
					{afterTopBar ? (
						<div data-list-section-switcher className="grid content-center px-[var(--spacing-4)] pb-[var(--spacing-2)]">
							<div className="grid min-h-[var(--hit-target)] min-w-0 content-center">{afterTopBar}</div>
						</div>
					) : null}
				</div>
			)}
			<div
				data-frame-scroll
				ref={scrollRef}
				onScroll={(event) => {
					if (positions && scrollKey) positions.current[scrollKey] = event.currentTarget.scrollTop;
				}}
				className={cn(
					"min-h-0 flex-1 overflow-y-auto overscroll-contain",
					phone
						? cn("pb-[var(--spacing-6)]", !fullWidthOnPhone && "px-[var(--spacing-4)]")
						: "px-[var(--spacing-2)] pb-[var(--spacing-4)]",
				)}
			>
				{children}
			</div>
		</div>
	);
}

export function PageFrame({
	edgeFade = false,
	title,
	titleAlign = "center",
	leading,
	action,
	afterTopBar,
	scrollOverlay,
	children,
	width = "reading",
	fullWidthOnPhone = false,
	scroll = true,
	hideHeader = false,
	floatingHeader = false,
	settingsHint,
	conversationHeader = false,
	showDetailAction = true,
	contextualHeader,
}: {
	/** Float a primary navigation bar over its own scroll view. */
	edgeFade?: boolean;
	title?: ReactNode;
	titleAlign?: "start" | "center";
	/** Beside the shell's leading control: the AI page's Bot switcher. */
	leading?: ReactNode;
	action?: ReactNode;
	afterTopBar?: ReactNode;
	scrollOverlay?: ReactNode;
	children: ReactNode;
	width?: "reading" | "full";
	/** Lists with their own horizontal row padding match ListFrame on phones. */
	fullWidthOnPhone?: boolean;
	scroll?: boolean;
	hideHeader?: boolean;
	floatingHeader?: boolean;
	settingsHint?: string | undefined;
	conversationHeader?: boolean;
	showDetailAction?: boolean;
	contextualHeader?:
		| { leading: ReactNode; title: ReactNode; action?: ReactNode; titleAlign?: "start" | "center" }
		| undefined;
}) {
	const {
		mode,
		left,
		right: shellRight,
		detailAction: shellDetailAction,
		detail,
		contentCovered,
		headerStatusHost,
	} = useShellChrome();
	const detailAction = showDetailAction ? shellDetailAction : null;
	const phone = mode === "mobile";
	const header = useChromeSize(
		"--frame-header-height",
		!hideHeader,
		undefined,
		Boolean(scrollOverlay) || floatingHeader || edgeFade,
	);
	return (
		<div
			data-shell-frame
			inert={contentCovered}
			aria-hidden={contentCovered || undefined}
			className={cn("relative flex min-h-0 flex-1 flex-col", contentCovered && "invisible")}
		>
			{hideHeader ? null : (
				<div
					ref={header}
					data-frame-header
					data-edge-fade={floatingHeader || edgeFade || undefined}
					data-floating-frame-header={floatingHeader || undefined}
					data-conversation-header={conversationHeader || undefined}
					className="shrink-0"
				>
					{contextualHeader ? (
						<TopBar
							left={contextualHeader.leading}
							center={contextualHeader.title}
							titleAlign={contextualHeader.titleAlign ?? "center"}
							right={contextualHeader.action}
							phone={phone}
						/>
					) : floatingHeader ? (
						<div
							data-floating-frame-controls
							className="glass-actions flex items-start justify-between gap-[var(--spacing-2)]"
						>
							{left || leading ? (
								<div data-floating-frame-leading className="flex min-w-0 items-center gap-[var(--spacing-2)]">
									<SettingsHintContext value={settingsHint}>{left}</SettingsHintContext>
									{leading}
								</div>
							) : null}
							{action || detailAction || shellRight || (headerStatusHost && !afterTopBar) ? (
								<div data-floating-frame-trailing className="ms-auto flex shrink-0 items-center gap-[var(--spacing-2)]">
									{headerStatusHost && !afterTopBar ? <div ref={headerStatusHost} data-header-status /> : null}
									{action}
									{detailAction}
									{shellRight}
								</div>
							) : null}
						</div>
					) : (
						<TopBar
							headerStatusHost={headerStatusHost}
							left={
								leading ? (
									<div
										data-frame-leading
										className="flex w-full min-w-0 items-center gap-[var(--spacing-2)] [&>button]:shrink-0"
									>
										{left}
										{leading}
									</div>
								) : (
									left
								)
							}
							center={title}
							right={
								<div className="flex items-center gap-[var(--spacing-2)]">
									{action}
									{detailAction}
									{shellRight}
								</div>
							}
							titleAlign={titleAlign}
							phone={phone}
						/>
					)}
					{floatingHeader && afterTopBar ? (
						<div data-floating-title>
							{afterTopBar}
							{headerStatusHost ? <div ref={headerStatusHost} data-header-status /> : null}
						</div>
					) : (
						afterTopBar
					)}
				</div>
			)}
			<div
				data-frame-scroll={!hideHeader || undefined}
				data-conversation-scroll={conversationHeader || undefined}
				inert={Boolean(scrollOverlay)}
				className={cn(
					"flex min-h-0 flex-1 flex-col",
					scroll && "overflow-y-auto overscroll-contain",
					phone && scroll && detail?.path.startsWith("/people/") && "touch-pan-y touch-pinch-zoom",
				)}
			>
				<div
					className={cn(
						"flex w-full flex-1 flex-col",
						width === "reading" && "mx-auto max-w-[var(--width-reading)]",
						phone
							? cn("py-[var(--spacing-4)]", !fullWidthOnPhone && "px-[var(--spacing-4)]")
							: "px-[var(--spacing-8)] py-[var(--spacing-6)]",
					)}
				>
					{children}
				</div>
			</div>
			{scrollOverlay}
		</div>
	);
}
