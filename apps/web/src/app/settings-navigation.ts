import type { SettingId } from "@yonder/protocol";
import type { MessageChannel } from "../features/me/index.ts";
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

export function channelsSettingsPath(botId: string, page?: MessageChannel | "external") {
	const detail = page === "external" ? ["channels", "feishu", "external"] : page ? ["channels", page] : ["channels"];
	return `${settingsPath(detail)}?bot=${encodeURIComponent(botId)}`;
}

/** Keep the parent pages mounted under their child, including a Bot's shortcut to Channels. */
export function settingsPagePaths(detail: readonly string[], channelOriginBotId?: string, deviceOrigin?: string) {
	const section = detail[0];
	if (section === "connectors" && detail[1] === "devices" && deviceOrigin === "/me/devices")
		return [deviceOrigin, "/me/connectors/devices"];
	if (section === "models" || (section === "bots" && detail[2] === "model")) {
		const pages = detail.map((_, index) => settingsPath(detail.slice(0, index + 1)));
		// Keep the list and nearest parent mounted alongside the current settings page.
		return pages.slice(-3);
	}
	const depth = section === "bots" || (section === "channels" && detail[2] === "external") ? 3 : 2;
	const pages = detail.slice(0, depth).map((_, index) => settingsPath(detail.slice(0, index + 1)));
	if (detail.length > depth && (section === "bots" || section === "channels")) {
		pages.push(settingsPath(detail));
	}
	if (section === "channels" && detail[1] === "external") pages.splice(1, 0, settingsPath(["channels", "feishu"]));
	if (section === "devices" && deviceOrigin && ["/me/account", "/me/connectors"].includes(deviceOrigin))
		return [deviceOrigin, ...pages];
	return section === "channels" && channelOriginBotId
		? ["/me/bots", botSettingsPath(channelOriginBotId), ...pages]
		: pages;
}
