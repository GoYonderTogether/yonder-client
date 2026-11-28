import { ICON_SIZE } from "@yonder/ui-tokens";
import { Globe } from "lucide-react";
import { useEffect } from "react";
import { interceptDesktopLinks, webPreviewUrl } from "../lib/document-navigation.ts";
import { isDesktopExperience, isDesktopShell } from "../lib/platform.ts";
import { ExternalWebPreview } from "./external-web-preview.tsx";
import type { DetailTabs } from "./use-detail-tabs.ts";

export function useDesktopLinkPreview(open: DetailTabs["open"]) {
	useEffect(() => {
		if (!isDesktopShell() || !isDesktopExperience() || !/Macintosh|Mac OS X|Windows/i.test(navigator.userAgent)) return;
		const openUrl = (value: string) => {
			const url = webPreviewUrl(value);
			if (!url) return;
			open({
				kind: "page",
				page: {
					key: "external-web-preview",
					title: url.host,
					icon: <Globe size={ICON_SIZE.sm} aria-hidden="true" />,
					content: <ExternalWebPreview key={url.href} url={url.href} />,
				},
			});
		};
		const stopClick = interceptDesktopLinks(openUrl);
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
	}, [open]);
}
