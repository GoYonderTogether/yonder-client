import type { Page } from "@playwright/test";

/** Two internal routes still present a single automatic choice alongside the user's own provider. */
export async function taskModels(page: Page) {
	await page.route("**/v1/providers", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						id: "prv_mine",
						scope: "user",
						origin: "cloud",
						name: "团队供应商",
						baseUrl: "https://example.test",
						protocol: "openai",
						models: ["reasoner"],
						modelChoices: { reasoner: "mdl_selected" },
						metadata: { reasoner: { name: "Test Reasoner", efforts: ["low", "high"] } },
						keyConfigured: true,
						enabled: true,
						isDefault: false,
					},
				],
				platformModels: [
					{ id: "mdl_flash", name: "DeepSeek Flash", enabled: true, isDefault: true },
					{ id: "mdl_glm", name: "GLM Flash", enabled: true, isDefault: false },
				],
			},
		}),
	);
}
