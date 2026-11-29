import { cn, MENU_SURFACE } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, Globe, Monitor } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { useDismiss } from "../navigation/use-dismiss.ts";
import { useWorkViewPlacement } from "./work-view-placement.ts";
import "./work-views.css";

export interface WorkView {
	id: string;
	kind: "browser" | "desktop";
	scope: "local" | "remote";
	title: string | null;
	status: "running" | "waiting" | "paused" | "failed";
	open?: (() => void) | undefined;
	previewUrl?: string | undefined;
}

export type WorkViewLabels = Record<WorkView["kind"] | WorkView["status"] | "trigger" | "list", string> & {
	open: (title: string) => string;
};

const WorkViewsContext = createContext({ phone: false, blocked: false });

export function WorkViewsHost({ children, phone, blocked }: { children: ReactNode; phone: boolean; blocked: boolean }) {
	return <WorkViewsContext value={{ phone, blocked }}>{children}</WorkViewsContext>;
}

export function WorkViews({ views, labels }: { views: readonly WorkView[]; labels: WorkViewLabels }) {
	return views.length ? <WorkViewStack views={views} labels={labels} /> : null;
}

function WorkViewStack({ views, labels }: { views: readonly WorkView[]; labels: WorkViewLabels }) {
	const { phone, blocked } = useContext(WorkViewsContext);
	const host = useRef<HTMLDivElement>(null);
	const safe = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const listId = useId();
	const [open, setOpen] = useState(false);
	const position = useWorkViewPlacement(host, safe, trigger, phone, blocked);
	const expanded = open && position !== null && position.maxHeight > 0;
	const title = (view: WorkView) => view.title?.trim() || labels[view.kind];
	const closeAndFocus = () => {
		setOpen(false);
		trigger.current?.focus({ preventScroll: true });
	};
	useDismiss(expanded, closeAndFocus, 19);
	useEffect(() => {
		if (!expanded) return;
		const outside = (event: Event) => {
			if (!host.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("focusin", outside);
		};
	}, [expanded]);
	return (
		<div data-work-views ref={host} data-work-views-mobile={phone || undefined}>
			<div data-work-views-safe ref={safe} aria-hidden="true" />
			<div
				data-work-views-anchor
				data-edge={position?.edge}
				data-rise={position?.rise || undefined}
				style={{ visibility: position ? undefined : "hidden", top: position?.y, left: position?.x }}
			>
				<button
					type="button"
					ref={trigger}
					data-work-views-trigger
					aria-label={labels.trigger}
					title={labels.list}
					aria-expanded={expanded}
					aria-controls={expanded ? listId : undefined}
					onClick={() => setOpen(!expanded)}
				>
					{views
						.slice(0, 3)
						.map((view, depth) => {
							const Icon = view.kind === "browser" ? Globe : Monitor;
							return (
								<span data-work-view-layer={depth} key={view.id} aria-hidden="true">
									{depth === 0 ? (
										view.scope === "local" && view.previewUrl ? (
											<img alt="" src={view.previewUrl} draggable={false} />
										) : (
											<Icon size={ICON_SIZE.sm} />
										)
									) : null}
								</span>
							);
						})
						.reverse()}
				</button>
				{expanded ? (
					<section
						aria-label={labels.list}
						id={listId}
						className={cn("work-view-list", MENU_SURFACE)}
						style={
							{
								"--work-views-menu-width": `${position.maxWidth}px`,
								maxHeight: position.maxHeight,
							} as CSSProperties
						}
					>
						<ul className="m-0 list-none p-0">
							{views.map((view) => {
								const Icon = view.kind === "browser" ? Globe : Monitor;
								const action = view.scope === "local" ? view.open : undefined;
								const body = (
									<>
										<span className="work-view-icon">
											<Icon size={ICON_SIZE.sm} aria-hidden="true" />
										</span>
										<span className="min-w-0 flex-1 truncate" title={title(view)}>
											{title(view)}
										</span>
										{view.status === "running" ? (
											<span className={action ? "sr-only" : "work-view-running"}>
												<span className="sr-only">{labels.running}</span>
											</span>
										) : (
											<span className="work-view-state" data-state={view.status}>
												{labels[view.status]}
											</span>
										)}
										{action ? <ChevronRight size={ICON_SIZE.sm} aria-hidden="true" /> : null}
									</>
								);
								return (
									<li key={view.id} data-work-view-row data-work-view-scope={view.scope}>
										{action ? (
											<button
												type="button"
												className="work-view-row"
												aria-label={labels.open(title(view))}
												onClick={() => {
													closeAndFocus();
													action();
												}}
											>
												{body}
											</button>
										) : (
											<div className="work-view-row">{body}</div>
										)}
									</li>
								);
							})}
						</ul>
					</section>
				) : null}
			</div>
		</div>
	);
}
