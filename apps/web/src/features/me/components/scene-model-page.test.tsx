// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	scenes: {
		scenes: [
			{
				scene: "chat",
				choice: null,
				payer: "platform",
				effective: { providerId: "p", model: "标准", payer: "platform" },
			},
			{
				scene: "memory",
				choice: null,
				payer: "platform",
				effective: { providerId: "p", model: "标准", payer: "platform" },
			},
			{
				scene: "proactive",
				choice: "prv_mine",
				payer: "platform",
				effective: { providerId: "prv_mine", model: "m", payer: "platform" },
			},
		] as {
			scene: string;
			choice: string | null;
			payer: "platform" | "quota";
			effective: { providerId: string; model: string; payer: "platform" | "quota" };
		}[],
	},
	save: vi.fn(),
	failed: false,
	saveFailed: false,
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useSceneModels: () => ({ data: state.failed ? undefined : state.scenes, isError: state.failed }),
	useProviders: () => ({
		data: {
			platformModels: [{ id: "mdl_standard", name: "标准", enabled: true, isDefault: true }],
			items: [
				{
					id: "prv_mine",
					scope: "user",
					name: "Mine",
					baseUrl: "https://x.example",
					protocol: "openai-chat",
					models: ["m"],
					enabled: true,
					keyConfigured: true,
					isDefault: false,
					origin: "cloud",
				},
			],
		},
	}),
	useSceneActions: () => ({ save: { mutate: state.save, isPending: false, isError: state.saveFailed } }),
}));

import { AppNoticeProvider } from "../../shared/notice.tsx";
import { SceneModelPage } from "./scenes-section.tsx";

function show(scene: "chat" | "memory" | "proactive") {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AppNoticeProvider>
				<SceneModelPage scene={scene} />
			</AppNoticeProvider>
		</I18nextProvider>,
	);
}

test("choosing 「follow」 saves a null choice and says it was saved", async () => {
	state.save.mockReset();
	state.save.mockImplementation((_body: unknown, { onSuccess }: { onSuccess: () => void }) => onSuccess());
	show("proactive");
	// The scene answers with the own provider, so the follow row is the one that is not checked.
	expect(screen.getByRole("radio", { name: "Follow global default" })).not.toBeChecked();
	expect(screen.getByRole("radio", { name: "Mine" })).toBeChecked();
	await userEvent.click(screen.getByRole("radio", { name: "Follow global default" }));
	expect(state.save.mock.calls.at(-1)?.[0]).toEqual({ scene: "proactive", body: { choice: null } });
	expect(await screen.findByText("Saved")).toBeVisible();
});

test("picking the official model or the own provider saves that id", async () => {
	state.save.mockReset();
	show("chat");
	await userEvent.click(screen.getByRole("radio", { name: "Yonder Auto" }));
	expect(state.save.mock.calls[0]?.[0]).toEqual({ scene: "chat", body: { choice: "mdl_standard" } });
	await userEvent.click(screen.getByRole("radio", { name: "Mine" }));
	expect(state.save.mock.calls[1]?.[0]).toEqual({ scene: "chat", body: { choice: "prv_mine" } });
});

test("a scene whose save failed shows the real failure, not 「已保存」", async () => {
	state.save.mockReset();
	state.saveFailed = true;
	show("memory");
	await userEvent.click(screen.getByRole("radio", { name: "Mine" }));
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not save model settings");
	expect(screen.queryByText("Saved")).toBeNull();
	state.saveFailed = false;
});

test("only memory shows the payer control; chat has none", () => {
	const memory = show("memory");
	expect(within(memory.container).getByRole("radiogroup", { name: "Cost" })).toBeVisible();
	expect(within(memory.container).getByRole("radio", { name: "On the platform" })).toBeChecked();
	memory.unmount();
	show("chat");
	expect(screen.queryByRole("radiogroup", { name: "Cost" })).toBeNull();
});

test("the payer control updates only the payer", async () => {
	state.save.mockReset();
	show("memory");
	await userEvent.click(screen.getByRole("radio", { name: "My quota" }));
	expect(state.save.mock.calls[0]?.[0]).toEqual({ scene: "memory", body: { payer: "quota" } });
});

test("a scene on the person's own provider hides the payer control and says the key pays", () => {
	show("proactive");
	expect(screen.getByRole("radio", { name: "Mine" })).toBeChecked();
	expect(screen.queryByRole("radiogroup", { name: "Cost" })).toBeNull();
	expect(screen.getByText("My key")).toBeVisible();
});
