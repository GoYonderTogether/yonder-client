import type { SettingId } from "@yonder/protocol";
import { localFilesSupported } from "../lib/local-files.ts";

// Cards and links use the same public setting ID. Only a native desktop has the subscription editor.
export function panelPath(id: SettingId, path: string, botId?: string) {
	if (id === "model-add-openai" && localFilesSupported()) return "/me/models/suppliers/add-openai";
	return `/me/${path.replace(":bot", () => encodeURIComponent(botId ?? ""))}`;
}

function settingsPath(detail: readonly string[]) {
	return `/me/${detail.map(encodeURIComponent).join("/")}`;
}

export function botSettingsPath(botId: string) {
	return settingsPath(["bots", botId]);
}

/** Keep the parent pages mounted under their child. */
export function settingsPagePaths(detail: readonly string[], deviceOrigin?: string) {
	const section = detail[0];
	if (section === "connectors" && detail[1] === "devices" && deviceOrigin === "/me/devices")
		return [deviceOrigin, "/me/connectors/devices"];
	if (section === "models" || (section === "bots" && detail[2] === "model")) {
		const pages = detail.map((_, index) => settingsPath(detail.slice(0, index + 1)));
		// Keep the list and nearest parent mounted alongside the current settings page.
		return pages.slice(-3);
	}
	const depth = section === "bots" ? 3 : 2;
	const pages = detail.slice(0, depth).map((_, index) => settingsPath(detail.slice(0, index + 1)));
	if (detail.length > depth && section === "bots") {
		pages.push(settingsPath(detail));
	}
	if (section === "devices" && deviceOrigin && ["/me/account", "/me/connectors"].includes(deviceOrigin))
		return [deviceOrigin, ...pages];
	return pages;
}
