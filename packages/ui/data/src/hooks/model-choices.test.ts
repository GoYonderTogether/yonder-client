import type { Provider, ProviderList } from "@yonder/protocol";
import { expect, test } from "vitest";
import { defaultChoiceId, findModelChoice, modelChoices } from "./model-choices.ts";

const own = (overrides: Partial<Provider>): Provider => ({
	id: "prv_own",
	scope: "user",
	name: "Mine",
	baseUrl: "https://example.org",
	protocol: "openai-chat",
	models: ["m"],
	keyConfigured: true,
	enabled: true,
	isDefault: false,
	origin: "cloud",
	...overrides,
});

test("platform models come first, then own providers, with device ones marked", () => {
	const list: ProviderList = {
		platformModels: [
			{ id: "m1", name: "DeepSeek", enabled: true, isDefault: true },
			{ id: "m2", name: "Off", enabled: false, isDefault: false },
		],
		items: [
			own({}),
			own({
				id: "prv_dev",
				name: "Local",
				origin: "device",
				deviceId: "dev_1",
				deviceName: "Studio Mac",
				deviceStatus: "online",
			}),
		],
	};
	expect(modelChoices(list).map((c) => [c.id, c.source, c.usable])).toEqual([
		["m1", "platform", true],
		["prv_own", "own", true],
		["prv_dev", "device", true],
	]);
	expect(modelChoices(list)[2]?.deviceName).toBe("Studio Mac");
	expect(defaultChoiceId(list)).toBe("m1");
});

test("an own provider without a key is listed but cannot be picked", () => {
	const list: ProviderList = { platformModels: [], items: [own({ keyConfigured: false })] };
	expect(modelChoices(list)[0]?.usable).toBe(false);
});

test("the person's own default wins over the platform's", () => {
	const list: ProviderList = {
		platformModels: [{ id: "m1", name: "DeepSeek", enabled: true, isDefault: false }],
		items: [own({ isDefault: true })],
	};
	expect(defaultChoiceId(list)).toBe("prv_own");
	expect(defaultChoiceId(undefined)).toBeNull();
});

test("exact choices preserve model names, supported efforts, and legacy settings when a relay goes offline", () => {
	const list: ProviderList = {
		defaultChoice: "mdl_second",
		platformModels: [{ id: "mdl_official", name: "Official", enabled: true, isDefault: false, multiplier: 1 }],
		items: [
			own({
				id: "prv_device",
				name: "Studio provider",
				origin: "device",
				deviceStatus: "offline",
				deviceName: "Studio Mac",
				models: ["qwen", "llama"],
				modelChoices: { qwen: "mdl_first", llama: "mdl_second" },
				defaultModel: "llama",
				metadata: { llama: { name: "Local Llama", efforts: ["low", "high", "unsupported"] } },
			}),
		],
	};
	const choices = modelChoices(list);
	expect(choices.map((choice) => choice.id)).toEqual(["mdl_official", "mdl_first", "mdl_second"]);
	expect(choices[0]).not.toHaveProperty("multiplier");
	expect(choices[0]?.name).toBe("Yonder");
	expect(findModelChoice(choices, "prv_device")).toMatchObject({
		id: "mdl_second",
		name: "Local Llama",
		providerName: "Studio provider",
		deviceName: "Studio Mac",
		deviceStatus: "offline",
		efforts: ["low", "high"],
		usable: false,
	});
	expect(defaultChoiceId(list)).toBe("mdl_second");
});

test("the automatic option prefers the baseline while preserving legacy lookups", () => {
	const options = modelChoices(
		{
			items: [],
			baselineChoice: "mdl_base",
			platformModels: [
				{ id: "mdl_old", name: "Legacy", enabled: true, isDefault: false },
				{ id: "mdl_base", name: "Base", enabled: true, isDefault: true },
			],
		},
		"Yonder Auto",
	);
	expect(options[0]?.id).toBe("mdl_base");
	expect(findModelChoice(options, "mdl_old")?.name).toBe("Yonder Auto");
});
