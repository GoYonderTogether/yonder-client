// WebView2 < 120 lacks URL.canParse, which markdown renderers call while rendering links.
if (typeof URL !== "undefined" && typeof URL.canParse !== "function") {
	URL.canParse = (url: string | URL, base?: string | URL) => {
		try {
			new URL(url, base);
			return true;
		} catch {
			return false;
		}
	};
}

import { resolveDownload } from "./features/landing/downloads.ts";
import { BUILD_VERSION } from "./lib/config.ts";
import { isTauri } from "./lib/keychain.ts";
import { isIosHomeScreenWebApp } from "./lib/platform.ts";
import { registerWebAppWorker } from "./lib/web-push.ts";
import { browserBeta } from "./updates/channel-path.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

const download = location.pathname === "/download" || location.pathname === "/download/";
if (import.meta.env.VITE_YONDER_ENVIRONMENT === "internal") {
	root.replaceChildren();
	void import("./internal/controller.tsx").then(({ mountController }) => mountController(root));
} else if ((location.pathname === "/" || download) && !isTauri() && !isIosHomeScreenWebApp()) {
	const { href } = resolveDownload(BUILD_VERSION, __YONDER_IOS_DOWNLOAD__);
	for (const link of root.querySelectorAll<HTMLAnchorElement>("[data-intro-download]")) link.href = href;
	void import("./app/mount-landing.tsx").then(({ mountLanding }) => mountLanding(root, download));
} else {
	void import("./app/mount-app.tsx").then(({ mountApp }) => mountApp(root));
}

if (
	import.meta.env.PROD &&
	import.meta.env.VITE_YONDER_ENVIRONMENT !== "internal" &&
	!isTauri() &&
	!browserBeta(window.location.pathname) &&
	window.isSecureContext &&
	"serviceWorker" in navigator
) {
	window.addEventListener("load", () => void registerWebAppWorker().catch(() => {}), { once: true });
}
