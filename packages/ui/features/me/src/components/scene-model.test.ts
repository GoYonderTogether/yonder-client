import type { SceneModel } from "@yonder/protocol";
import { expect, test } from "vitest";
import {
	parseScenePage,
	sceneHasPayer,
	scenePayerWord,
	sceneRadioValue,
	sceneSubtitle,
	sceneUsesOwnKey,
} from "./scene-model.ts";

const scene = (overrides: Partial<SceneModel>): SceneModel => ({
	scene: "chat",
	choice: null,
	payer: "platform",
	effective: { providerId: "prv_platform", model: "deepseek-flash", payer: "platform" },
	...overrides,
});

const t = ((key: string) => {
	if (key === "models.paidBy.key") return "My key";
	if (key === "models.paidBy.quota") return "My quota";
	return "On the platform";
}) as unknown as Parameters<typeof sceneSubtitle>[2];

const choices = [
	{ id: "mdl_standard", name: "标准", source: "platform" as const, usable: true },
	{ id: "prv_mine", name: "Mine", source: "own" as const, usable: true },
];

test("a scene following the fallback reads as a platform payer", () => {
	const entry = scene({});
	expect(scenePayerWord(entry, choices)).toBe("platform");
	expect(sceneUsesOwnKey(entry, choices)).toBe(false);
	expect(sceneRadioValue(entry)).toBe("");
});

test("a scene answering with an own provider pays with the person's key, never the quota", () => {
	const entry = scene({
		choice: "prv_mine",
		payer: "quota",
		effective: { providerId: "prv_mine", model: "m", payer: "quota" },
	});
	expect(scenePayerWord(entry, choices)).toBe("key");
	expect(sceneUsesOwnKey(entry, choices)).toBe(true);
	expect(sceneRadioValue(entry)).toBe("prv_mine");
});

test("a platform scene set to the quota says so", () => {
	// The effective payer is what an answer is charged to, so a fallback to the platform pool reads as such.
	expect(
		scenePayerWord(scene({ payer: "quota", effective: { providerId: "p", model: "m", payer: "quota" } }), choices),
	).toBe("quota");
	expect(scenePayerWord(scene({ payer: "quota" }), choices)).toBe("platform");
});

test("the subtitle names the model and who pays, never the platform's provider id", () => {
	expect(sceneSubtitle(scene({}), choices, t)).toBe("deepseek-flash · On the platform");
	expect(
		sceneSubtitle(
			scene({ choice: "prv_mine", effective: { providerId: "prv_mine", model: "m", payer: "quota" } }),
			choices,
			t,
		),
	).toBe("Mine · My key");
});

test("following a fallback that is the person's own provider also pays with the key", () => {
	const entry = scene({
		choice: null,
		effective: { providerId: "prv_mine", model: "m", payer: "platform" },
	});
	expect(scenePayerWord(entry, choices)).toBe("key");
	expect(sceneUsesOwnKey(entry, choices)).toBe(true);
});

test("only memory and proactive take a payer choice", () => {
	expect(sceneHasPayer("memory")).toBe(true);
	expect(sceneHasPayer("proactive")).toBe(true);
	expect(sceneHasPayer("chat")).toBe(false);
	expect(sceneHasPayer("task")).toBe(false);
	expect(sceneHasPayer("schedule")).toBe(false);
});

test("a scene path segment parses back to one of the five scenes, anything else is null", () => {
	expect(parseScenePage("scene-memory")).toBe("memory");
	expect(parseScenePage("scene-proactive")).toBe("proactive");
	expect(parseScenePage("scene-unknown")).toBeNull();
	expect(parseScenePage("edit-prv")).toBeNull();
	expect(parseScenePage(null)).toBeNull();
});
