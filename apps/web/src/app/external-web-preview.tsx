import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { Overlay, SidePageActions } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ExternalLink, Maximize2 } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "./app-notice.tsx";
import { useExternalWebview } from "./use-external-webview.ts";

export function ExternalWebPreview({ url }: { url: string }) {
	const { t } = useTranslation();
	const showNotice = useAppNotice();
	const slot = useRef<HTMLDivElement>(null);
	const [expanded, setExpanded] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const view = useExternalWebview(slot, url, attempt);
	const openInBrowser = async () => {
		try {
			const { invoke } = await import("@tauri-apps/api/core");
			await invoke("open_external_preview_in_browser", { url: view.url });
		} catch {
			showNotice({ key: "web-preview-browser", text: t("nav.openInBrowserFailed"), tone: "error" });
		}
	};
	const arrow = (
		<IconButton size="sm" aria-label={t("nav.openInBrowser")} title={t("nav.openInBrowser")} onClick={openInBrowser}>
			<ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
		</IconButton>
	);
	const reader = (
		<div className="flex h-full min-h-0 flex-1 flex-col">
			<div className="flex shrink-0 items-center gap-[var(--spacing-2)] border-b border-[var(--color-border-subtle)] px-[var(--spacing-3)] py-[var(--spacing-1)]">
				<span
					className="min-w-0 flex-1 truncate text-caption text-[var(--color-text-secondary)]"
					dir="ltr"
					title={view.url}
				>
					{view.url}
				</span>
				{expanded ? arrow : null}
			</div>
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
			<SidePageActions placement="title">
				{arrow}
				<IconButton
					size="sm"
					aria-label={t("nav.expandWebPreview")}
					title={t("nav.expandWebPreview")}
					onClick={() => setExpanded(true)}
				>
					<Maximize2 size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
			</SidePageActions>
			{expanded ? null : reader}
			<Overlay
				open={expanded}
				onClose={() => setExpanded(false)}
				title={new URL(view.url).host}
				mode="wide"
				size="wide"
				closeLabel={t("app.close")}
			>
				{expanded ? reader : null}
			</Overlay>
		</>
	);
}
