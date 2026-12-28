import type { Provider, ProviderList, SceneModel } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { promoteSubscription } from "./chatgpt-primary.ts";

function setup() {
	const model = "gpt-6.3-astra";
	const provider: Provider = {
		id: "own",
		name: "GPT",
		origin: "device",
		scope: "user",
		protocol: "openai-responses",
		baseUrl: "",
		enabled: true,
		isDefault: false,
		keyConfigured: false,
		deviceId: "desktop",
		deviceStatus: "online",
		endpointId: "second",
		models: [model],
		modelChoices: { [model]: "selected" },
	};
	const list: ProviderList = {
		items: [{ ...provider, id: "other", endpointId: "first", modelChoices: { [model]: "wrong" } }, provider],
		platformModels: [],
		modelOrder: ["one", "selected", "two"],
	};
	const chat: SceneModel = {
		scene: "chat",
		choice: null,
		payer: "platform",
		effective: { providerId: "own", model, payer: "platform" },
	};
	return {
		accountId: "secondAccount",
		model,
		deviceId: "desktop",
		read: vi.fn(async () => ({
			saved: true,
			name: "Test",
			note: null,
			selectedAccountId: null,
			selectedModel: null,
			accounts: [
				{
					id: "secondAccount",
					email: null,
					status: "connected" as const,
					models: [{ id: model, label: model }],
					botModel: model,
					botEndpointId: "second",
				},
			],
		})),
		providers: vi.fn(async () => list),
		saveOrder: vi.fn(async (modelOrder: string[]) => ({ ...list, modelOrder, defaultChoice: "selected" })),
		chat: vi.fn(async () => chat),
		saveChat: vi.fn(async (modelOrder: string[]) => ({ ...chat, modelOrder })),
	};
}
test("waits for the selected account's online relay and preserves fallback order", async () => {
	const input = setup();
	const list = await input.providers();
	input.providers.mockResolvedValueOnce({
		...list,
		items: list.items.map((row) => ({ ...row, deviceStatus: "offline" })),
	});
	await promoteSubscription(input);
	expect(input.saveOrder).toHaveBeenCalledWith(["selected", "one", "two"]);
	expect(input.saveChat).not.toHaveBeenCalled();
});
test("updates a chat override that would still route to the platform", async () => {
	const input = setup();
	input.chat.mockResolvedValue({
		...(await input.chat()),
		choice: "older",
		effective: { providerId: "platform", model: "other", payer: "platform" },
	});
	await promoteSubscription(input);
	expect(input.saveChat).toHaveBeenCalledWith(["selected", "older"]);
});
test("refuses stale grants and mismatched write receipts", async () => {
	const input = setup();
	const stale = await input.read();
	for (const account of stale.accounts) account.botEndpointId = "revoked";
	input.read.mockResolvedValueOnce(await input.read()).mockResolvedValueOnce(stale);
	await expect(promoteSubscription(input)).rejects.toThrow("primary_failed");
	expect(input.saveOrder).not.toHaveBeenCalled();
	input.saveOrder.mockResolvedValueOnce({
		...(await input.providers()),
		modelOrder: ["other"],
		defaultChoice: "other",
	});
	await expect(promoteSubscription(input)).rejects.toThrow("primary_failed");
	expect(input.saveChat).not.toHaveBeenCalled();
});

test("retry finishes the explicit chat override without rewriting a committed account order", async () => {
	const input = setup();
	input.providers.mockResolvedValue({
		...(await input.providers()),
		defaultChoice: "selected",
		modelOrder: ["selected", "other"],
	});
	input.chat.mockResolvedValue({
		...(await input.chat()),
		choice: "older",
		effective: { providerId: "other", model: "other", payer: "platform" },
	});
	await promoteSubscription(input);
	expect(input.saveOrder).not.toHaveBeenCalled();
	expect(input.saveChat).toHaveBeenCalledWith(["selected", "older"]);
});
