import { isTauri } from "./lib/keychain.ts";
import { isIosHomeScreenWebApp } from "./lib/platform.ts";
import { registerWebAppWorker } from "./lib/web-push.ts";
import { browserBeta } from "./updates/channel-path.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

if (location.pathname === "/" && !isTauri() && !isIosHomeScreenWebApp()) {
	void import("./app/mount-landing.tsx").then(({ mountLanding }) => mountLanding(root));
} else {
	void import("./app/mount-app.tsx").then(({ mountApp }) => mountApp(root));
}

if (
	import.meta.env.PROD &&
	!isTauri() &&
	!browserBeta(window.location.pathname) &&
	window.isSecureContext &&
	"serviceWorker" in navigator
) {
	window.addEventListener("load", () => void registerWebAppWorker().catch(() => {}), { once: true });
}
