import { IconButton, Menu, TextInput } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowLeft, ArrowRight, Ellipsis, ExternalLink } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import { TaskBrowserEngineDialog } from "../features/shared/task-browser-engine-dialog.tsx";
import { webPreviewUrl } from "../lib/document-navigation.ts";
import { type ExternalBrowserEngine, selectTaskBrowserEngine } from "../lib/task-browser-engines.ts";

type BrowserToolbarProps = {
	url: string;
	navigate?: ((url: string) => void | Promise<void>) | undefined;
	back?: (() => Promise<void>) | undefined;
	forward?: (() => Promise<void>) | undefined;
	openDefault?: (() => Promise<void>) | undefined;
	taskBrowser?: boolean;
};

export function BrowserToolbar({ url, navigate, back, forward, openDefault, taskBrowser }: BrowserToolbarProps) {
	const { t } = useTranslation();
	const showNotice = useAppNotice();
	const [draft, setDraft] = useState<string>();
	const [engine, setEngine] = useState<ExternalBrowserEngine>();
	const handleError = (message: "nav.browserActionFailed" | "nav.browserAddressInvalid" | "nav.openInBrowserFailed") =>
		showNotice({ key: "browser-action", text: t(message), tone: "error" });
	const browserUrl = webPreviewUrl(url)?.href;
	const openInBrowser = async () => {
		if (!browserUrl) return;
		try {
			if (openDefault) await openDefault();
			else {
				const { invoke } = await import("@tauri-apps/api/core");
				await invoke("open_external_preview_in_browser", { url: browserUrl });
			}
		} catch {
			handleError("nav.openInBrowserFailed");
		}
	};
	const more = t("app.more");
	const openLabel = t("nav.openInBrowser");
	const address = t("nav.browserAddress");
	const goBack = t("nav.browserBack");
	const goForward = t("nav.browserForward");
	return (
		<>
			<form
				className="flex w-full min-w-0 items-center gap-[var(--spacing-1)]"
				aria-label={address}
				onSubmit={(event) => {
					event.preventDefault();
					if (!navigate || draft === undefined) return;
					const value = draft.trim();
					const next = value && webPreviewUrl(/^https?:\/\//iu.test(value) ? value : `https://${value}`);
					if (!next) return handleError("nav.browserAddressInvalid");
					void Promise.resolve(navigate(next.href)).then(
						() => setDraft(undefined),
						() => handleError("nav.browserActionFailed"),
					);
				}}
			>
				<IconButton
					size="sm"
					aria-label={goBack}
					title={goBack}
					disabled={!back}
					onClick={() => void back?.().catch(() => handleError("nav.browserActionFailed"))}
				>
					<ArrowLeft size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
				<IconButton
					size="sm"
					aria-label={goForward}
					title={goForward}
					disabled={!forward}
					onClick={() => void forward?.().catch(() => handleError("nav.browserActionFailed"))}
				>
					<ArrowRight size={ICON_SIZE.sm} aria-hidden="true" />
				</IconButton>
				<TextInput
					aria-label={address}
					fieldSize="sm"
					className="min-w-0 flex-1"
					dir="ltr"
					inputMode="url"
					autoComplete="off"
					spellCheck={false}
					readOnly={!navigate}
					value={navigate ? (draft ?? url) : url}
					onChange={(event) => setDraft(event.currentTarget.value)}
					onBlur={() => setDraft(undefined)}
				/>
				{taskBrowser ? (
					<Menu
						label={more}
						items={[
							{ id: "builtin", label: t("nav.browserEngineBuiltin") },
							{ id: "chrome", label: t("nav.browserEngineUse", { name: "Chrome" }) },
							{ id: "edge", label: t("nav.browserEngineUse", { name: "Edge" }) },
							{
								id: "default-browser",
								label: openLabel,
								icon: <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />,
								disabled: !browserUrl,
							},
						]}
						onSelect={(id) => {
							if (id === "default-browser") void openInBrowser();
							else if (id === "chrome" || id === "edge") setEngine(id);
							else if (id === "builtin")
								void selectTaskBrowserEngine({ engine: "builtin" }).then(
									() => showNotice({ key: "browser-engine", text: t("nav.browserEngineNewSessions") }),
									() => handleError("nav.browserActionFailed"),
								);
						}}
						trigger={(props) => (
							<IconButton {...props} size="sm" aria-label={more} title={more}>
								<Ellipsis size={ICON_SIZE.sm} aria-hidden="true" />
							</IconButton>
						)}
					/>
				) : (
					<IconButton
						size="sm"
						aria-label={openLabel}
						title={openLabel}
						disabled={!browserUrl}
						onClick={() => void openInBrowser()}
					>
						<ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
					</IconButton>
				)}
			</form>
			{engine ? <TaskBrowserEngineDialog key={engine} engine={engine} close={() => setEngine(undefined)} /> : null}
		</>
	);
}
