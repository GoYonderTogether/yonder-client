import { expect, test } from "vitest";
import { settingsPagePaths } from "./settings-navigation.ts";

test("direct settings links keep their semantic parent and treat an encoded Bot ID as one segment", () => {
	expect(settingsPagePaths(["bots", "bot/a", "profile"])).toEqual([
		"/me/bots",
		"/me/bots/bot%2Fa",
		"/me/bots/bot%2Fa/profile",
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
	expect(settingsPagePaths(["connectors", "devices"], "/me/devices")).toEqual([
		"/me/devices",
		"/me/connectors/devices",
	]);
	expect(settingsPagePaths(["connectors", "devices"])).toEqual(["/me/connectors", "/me/connectors/devices"]);
	expect(settingsPagePaths(["devices", "welcome"])).toEqual(["/me/devices", "/me/devices/welcome"]);
});
