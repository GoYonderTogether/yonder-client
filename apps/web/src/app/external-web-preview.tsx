import { Button, IconButton, Spinner } from "@yonder/ui-components";
import { SidePageActions } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { AppWindow } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import { BrowserToolbar } from "./browser-toolbar.tsx";
import { useExternalWebview } from "./use-external-webview.ts";

export function ExternalWebPreview({ url }: { url: string }) {
	const { t } = useTranslation();
	const inlineSlot = useRef<HTMLDivElement>(null);
	const notify = useAppNotice();
	const [attempt, setAttempt] = useState(0);
	const [destination, setDestination] = useState(url);
	const view = useExternalWebview(inlineSlot, destination, attempt);
	const toolbar = (
		<BrowserToolbar
			url={view.url}
			navigate={(next) => {
				setDestination(next);
				setAttempt((current) => current + 1);
			}}
		/>
	);
	const openWindow = async () => {
		try {
			const { invoke } = await import("@tauri-apps/api/core");
			await invoke("open_external_preview_window", { url: view.url });
		} catch {
			notify({ key: "external-preview-window", tone: "error", text: t("nav.browserActionFailed") });
		}
	};
	return (
		<>
			<SidePageActions placement="title">
				<IconButton
					size="sm"
					aria-label={t("nav.openWebPreviewWindow")}
					title={t("nav.openWebPreviewWindow")}
					onClick={() => void openWindow()}
				>
					<AppWindow size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
			</SidePageActions>
			<SidePageActions>{toolbar}</SidePageActions>
			<div className="flex h-full min-h-0 flex-1 flex-col">
				<div
					ref={inlineSlot}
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
		</>
	);
}
