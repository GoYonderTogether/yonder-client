import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import { interceptExternalLinks, webPreviewUrl } from "../lib/document-navigation.ts";
import { isTauri } from "../lib/keychain.ts";
import { supportsDesktopBrowser } from "../lib/platform.ts";
import { ExternalWebPreview } from "./external-web-preview.tsx";
import type { DetailTabs } from "./use-detail-tabs.ts";

export function useExternalLinks(open: DetailTabs["open"]) {
	const notify = useAppNotice();
	const { t } = useTranslation();
	useEffect(() => {
		if (!supportsDesktopBrowser()) {
			return interceptExternalLinks((url, link) => {
				if (!isTauri()) {
					window.open(url, "_blank", "noopener,noreferrer");
					return;
				}
				const args = link.hasAttribute("data-inspiration-source") ? { url, inApp: true } : { url };
				void import("@tauri-apps/api/core")
					.then(({ invoke }) => invoke("open_external_preview_in_browser", args))
					.catch(() => notify({ key: "browser-action", tone: "error", text: t("nav.openInBrowserFailed") }));
			});
		}
		const openUrl = (value: string) => {
			const url = webPreviewUrl(value);
			if (!url) return;
			open(
				{
					kind: "page",
					page: {
						key: "external-web-preview",
						title: url.host,
						desktopHeader: "browser",
						icon: <Globe size={ICON_SIZE.sm} aria-hidden="true" />,
						content: <ExternalWebPreview key={url.href} url={url.href} />,
					},
				},
				{ replaceStandalone: "bot-status" },
			);
		};
		const stopClick = interceptExternalLinks(openUrl);
		let disposed = false;
		let stopNative: (() => void) | undefined;
		void import("@tauri-apps/api/event")
			.then(({ listen }) => listen<string>("desktop:external-url", ({ payload }) => openUrl(payload)))
			.then((stop) => {
				if (disposed) stop();
				else stopNative = stop;
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			stopClick();
			stopNative?.();
		};
	}, [notify, open, t]);
}
