import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { Overlay, SidePageActions } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Maximize2 } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BrowserToolbar } from "./browser-toolbar.tsx";
import { useExternalWebview } from "./use-external-webview.ts";

export function ExternalWebPreview({ url }: { url: string }) {
	const { t } = useTranslation();
	const inlineSlot = useRef<HTMLDivElement>(null);
	const dialogSlot = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const [destination, setDestination] = useState(url);
	const view = useExternalWebview(inlineSlot, dialogSlot, destination, attempt);
	const toolbar = (
		<BrowserToolbar
			url={view.url}
			navigate={(next) => {
				setDestination(next);
				setAttempt((current) => current + 1);
			}}
		/>
	);
	const reader = (slot: RefObject<HTMLDivElement | null>) => (
		<div className="flex h-full min-h-0 flex-1 flex-col">
			{expanded ? (
				<div className="shrink-0 border-b border-[var(--color-border-subtle)] px-[var(--spacing-4)] py-[var(--spacing-2)]">
					{toolbar}
				</div>
			) : null}
			<div
				ref={slot}
				data-external-webview
				className="mx-[var(--spacing-2)] mb-[var(--spacing-2)] flex min-h-0 flex-1 items-center justify-center"
			>
				{view.status === "loading" ? (
					<Spinner label={t("nav.loadingWebPreview")} />
				) : view.status === "failed" ? (
					<div className="flex flex-col items-center gap-[var(--spacing-3)] px-[var(--spacing-3)] text-center">
						<p role="status" className="text-caption text-[var(--color-text-secondary)]">
							{t("nav.webPreviewFailed")}
						</p>
						<Button size="sm" variant="secondary" onClick={() => setAttempt(attempt + 1)}>
							{t("app.retry")}
						</Button>
					</div>
				) : null}
			</div>
		</div>
	);
	return (
		<>
			{!expanded ? (
				<>
					<SidePageActions placement="title">
						<IconButton
							size="sm"
							aria-label={t("nav.expandWebPreview")}
							title={t("nav.expandWebPreview")}
							onClick={() => setExpanded(true)}
						>
							<Maximize2 size={ICON_SIZE.sm} aria-hidden="true" />
						</IconButton>
					</SidePageActions>
					<SidePageActions>{toolbar}</SidePageActions>
				</>
			) : null}
			{expanded ? null : reader(inlineSlot)}
			<Overlay
				open={expanded}
				onClose={() => setExpanded(false)}
				title={new URL(view.url).host}
				mode="wide"
				size="wide"
				closeLabel={t("app.close")}
			>
				{expanded ? reader(dialogSlot) : null}
			</Overlay>
		</>
	);
}
