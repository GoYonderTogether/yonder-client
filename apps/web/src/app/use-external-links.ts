import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import { interceptExternalLinks } from "../lib/document-navigation.ts";
import { isTauri } from "../lib/keychain.ts";

export function useExternalLinks() {
	const notify = useAppNotice();
	const { t } = useTranslation();
	useEffect(
		() =>
			interceptExternalLinks((url) => {
				if (!isTauri()) {
					window.open(url, "_blank", "noopener,noreferrer");
					return;
				}
				void import("@tauri-apps/api/core")
					.then(({ invoke }) => invoke("open_external_link", { url }))
					.catch(() => notify({ key: "browser-action", tone: "error", text: t("nav.openInBrowserFailed") }));
			}, isTauri()),
		[notify, t],
	);
}
