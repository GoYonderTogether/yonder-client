import { expect, test } from "vitest";
import { channelsSettingsPath, settingsPagePaths } from "./settings-navigation.ts";

test("direct settings links keep their semantic parent and treat an encoded Bot ID as one segment", () => {
	expect(settingsPagePaths(["bots", "bot/a", "profile"])).toEqual([
		"/me/bots",
		"/me/bots/bot%2Fa",
		"/me/bots/bot%2Fa/profile",
	]);
});

test("the Channels picker is a query on one page, with an originating Bot parent only for its shortcut", () => {
	expect(channelsSettingsPath("bot/b")).toBe("/me/channels?bot=bot%2Fb");
	expect(channelsSettingsPath("bot/b", "wechat")).toBe("/me/channels/wechat?bot=bot%2Fb");
	expect(channelsSettingsPath("bot/b", "external")).toBe("/me/channels/feishu/external?bot=bot%2Fb");
	expect(settingsPagePaths(["channels"], "bot/a")).toEqual(["/me/bots", "/me/bots/bot%2Fa", "/me/channels"]);
	expect(settingsPagePaths(["channels"])).toEqual(["/me/channels"]);
	expect(settingsPagePaths(["channels", "feishu", "external"], "bot/a")).toEqual([
		"/me/bots",
		"/me/bots/bot%2Fa",
		"/me/channels",
		"/me/channels/feishu",
		"/me/channels/feishu/external",
	]);
	expect(settingsPagePaths(["channels", "external"])).toEqual([
		"/me/channels",
		"/me/channels/feishu",
		"/me/channels/external",
	]);
});

test("model settings keep the closest parent for quick back and direct links", () => {
	expect(settingsPagePaths(["models", "suppliers", "add-openai"])).toEqual([
		"/me/models",
		"/me/models/suppliers",
		"/me/models/suppliers/add-openai",
	]);
	expect(settingsPagePaths(["models", "bots", "bot/a", "allowed"])).toEqual([
		"/me/models/bots",
		"/me/models/bots/bot%2Fa",
		"/me/models/bots/bot%2Fa/allowed",
	]);
	expect(settingsPagePaths(["bots", "bot/a", "model", "default"])).toEqual([
		"/me/bots/bot%2Fa",
		"/me/bots/bot%2Fa/model",
		"/me/bots/bot%2Fa/model/default",
	]);
});

test("device app permissions and the optional local guide keep their actual parent", () => {
	expect(settingsPagePaths(["connectors", "devices"], undefined, "/me/devices")).toEqual([
		"/me/devices",
		"/me/connectors/devices",
	]);
	expect(settingsPagePaths(["connectors", "devices"])).toEqual(["/me/connectors", "/me/connectors/devices"]);
	expect(settingsPagePaths(["devices", "welcome"])).toEqual(["/me/devices", "/me/devices/welcome"]);
});
