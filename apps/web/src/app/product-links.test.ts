import { SETTINGS_CATALOG } from "@yonder/protocol";
import { expect, test } from "vitest";
import { productTarget } from "./product-links.ts";

const base = "https://yonderbot.net/open/";
test("each registered settings panel resolves; an inline switch is not a navigation target", () => {
	for (const [id, entry] of Object.entries(SETTINGS_CATALOG)) {
		const target = productTarget(base + id, "bot_1");
		if (entry.mode === "inline") {
			expect(target).toBeNull();
			continue;
		}
		expect(target?.path).toBe(`/me/${entry.path.replace(":bot", "bot_1")}`);
		if ("connectorId" in entry) expect(target?.connectorId).toBe(entry.connectorId);
	}
});
test("unknown URLs and changes of authority are not commands", () => {
	for (const url of [
		"https://user@yonderbot.net/open/devices",
		"https://yonderbot.net.example/open/memory",
		`${base}delete`,
		`${base}devices?do=logout`,
		`${base}chat/a/b/c`,
		`${base}bot-profile`,
		"javascript:alert(1)",
	])
		expect(productTarget(url)).toBeNull();
	expect(productTarget(`${base}chat/cnv_1/msg_1`)).toEqual({ conversation: "cnv_1", message: "msg_1" });
});
