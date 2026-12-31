// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ProviderList } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { ChatGptProvider, ChatGptProviderAdapter } from "./chatgpt-provider-settings.ts";
import { ModelsSection } from "./models-section.tsx";

const state = vi.hoisted(() => ({ list: {} as ProviderList, refetch: vi.fn(), save: vi.fn() }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({ data: state.list, refetch: state.refetch }),
	useProviderActions: () => ({ setDefaultOrder: { mutateAsync: state.save } }),
}));
const initial = {
	items: [],
	modelOrder: null,
	subtaskModelOrder: null,
	baselineChoice: "mdl_base",
	platformModels: [{ id: "mdl_base", name: "private", enabled: true, isDefault: true }],
} satisfies ProviderList;
const synced: ProviderList = {
	...initial,
	modelOrder: ["mdl_real"],
	defaultChoice: "mdl_real",
	items: [
		{
			id: "prv_local",
			origin: "device",
			scope: "user",
			deviceId: "computer",
			endpointId: "endpoint",
			deviceStatus: "online",
			enabled: true,
			keyConfigured: false,
			isDefault: true,
			name: "ChatGPT",
			baseUrl: "",
			protocol: "openai-responses",
			models: ["m"],
			modelChoices: { m: "mdl_real" },
		},
	],
};
function setup(page = "default", approved = false, grantedModelId = "") {
	state.list = approved ? synced : initial;
	state.refetch.mockReset().mockImplementation(async () => ({ data: state.list }));
	let local: ChatGptProvider = {
		name: "Personal",
		note: "keep",
		saved: true,
		selectedAccountId: "first",
		selectedModel: "x",
		accounts: [
			{ id: "first", status: "connected", email: null, models: [{ id: "x", label: "X" }] },
			{
				id: "second",
				status: "connected",
				email: null,
				models: [{ id: "m", label: "My model" }],
				...(approved ? { botModel: "m", botEndpointId: "endpoint" } : {}),
			},
		],
	};
	const adapter = {
		scope: "mine",
		deviceId: "computer",
		read: vi.fn(async () => local),
		subscribe: () => () => {},
		test: vi.fn(async () => ({ text: "OK" })),
		save: vi.fn(async (input: Parameters<ChatGptProviderAdapter["save"]>[0]) => (local = { ...local, ...input })),
		share: vi.fn(
			async (accountId: string, model: string | null) =>
				(local = {
					...local,
					accounts: local.accounts.map((a) =>
						a.id === accountId ? { ...a, botModel: model, botEndpointId: "endpoint" } : a,
					),
				}),
		),
		makePrimary: vi.fn(async () => {
			state.list = synced;
		}),
		authorize: vi.fn(),
		cancel: vi.fn(),
		models: vi.fn(),
		remove: vi.fn(),
		quota: vi.fn(),
		disconnect: vi.fn(),
	} satisfies ChatGptProviderAdapter;
	const view = render(
		<I18nextProvider i18n={createI18n("en")}>
			<ModelsSection
				page={page}
				onOpenPage={vi.fn()}
				chatGptProvider={adapter}
				localModels={[
					{
						id: "local:second:m",
						grantedModelId,
						name: "My model",
						usable: true,
						source: "local",
						providerName: "Personal · second",
						accountId: "second",
						modelId: "m",
						...(approved ? { botEndpointId: "endpoint" } : {}),
					},
				]}
			/>
		</I18nextProvider>,
	);
	return { adapter, view };
}
const add = () => screen.getByRole("button", { name: "Add My model" });
const confirm = () => screen.getByRole("button", { name: "Test & enable" });
test("primary + requires confirmation, saves the exact local selection, and never writes a synthetic ID", async () => {
	const { adapter } = setup();
	await userEvent.click(add());
	expect(screen.getByText(/Personal · second/, { selector: "p" })).toBeVisible();
	expect(adapter.test).not.toHaveBeenCalled();
	await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
	expect(adapter.save).not.toHaveBeenCalled();
	await userEvent.click(add());
	await userEvent.click(confirm());
	await waitFor(() => expect(adapter.makePrimary).toHaveBeenCalledWith("second", "m", expect.any(AbortSignal)));
	expect(adapter.test).toHaveBeenCalledWith("second", "m");
	expect(adapter.save).toHaveBeenCalledWith({
		name: "Personal",
		note: "keep",
		selectedAccountId: "second",
		selectedModel: "m",
	});
	expect(adapter.share).toHaveBeenCalledWith("second", "m");
	expect(adapter.test).toHaveBeenCalledBefore(adapter.share);
	expect(adapter.share).toHaveBeenCalledBefore(adapter.makePrimary);
	expect(state.save).not.toHaveBeenCalled();
	expect(state.refetch).toHaveBeenCalled();
});
test("a failed test sends no grant and an explicit retry can succeed", async () => {
	const { adapter } = setup();
	adapter.test.mockResolvedValueOnce({ text: " " });
	await userEvent.click(add());
	await userEvent.click(confirm());
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(adapter.save).not.toHaveBeenCalled();
	expect(adapter.share).not.toHaveBeenCalled();
	expect(adapter.makePrimary).not.toHaveBeenCalled();
	await userEvent.click(confirm());
	await waitFor(() => expect(adapter.makePrimary).toHaveBeenCalledTimes(1));
});
test.each([true, false])(
	"a failed chat switch rechecks actual order without overwriting it, committed=%s",
	async (committed) => {
		const { adapter } = setup();
		adapter.makePrimary.mockImplementationOnce(async () => {
			if (committed) state.list = synced;
			throw new Error("primary_failed");
		});
		await userEvent.click(add());
		await userEvent.click(confirm());
		expect(await screen.findByRole("alert")).toHaveTextContent(
			committed ? "first in the list" : "Assistant access was granted",
		);
		expect(state.save).not.toHaveBeenCalled();
		await userEvent.click(confirm());
		await waitFor(() => expect(adapter.makePrimary).toHaveBeenCalledTimes(2));
		expect(adapter.share).toHaveBeenCalledTimes(1);
	},
);
test("a linked subscription appears once and local task choices stay out of the server order", () => {
	const { view } = setup("default", true);
	expect(screen.queryByRole("button", { name: "Add My model" })).toBeNull();
	expect(screen.getByText("m")).toBeVisible();
	view.unmount();
	setup("subtask");
	expect(add()).toBeDisabled();
});

test.each(["", "m", "prior"])("the consent dialog warns only when changing a different grant (%s)", async (grant) => {
	setup("default", false, grant);
	await userEvent.click(add());
	expect(Boolean(screen.queryByText(/replaces the previous model grant/))).toBe(grant === "prior");
});

test("a concurrent grant change cannot be replaced without a new confirmation", async () => {
	const { adapter } = setup();
	await userEvent.click(add());
	const current = await adapter.read();
	adapter.read.mockResolvedValueOnce({
		...current,
		accounts: current.accounts.map((a) => ({ ...a, botModel: "other" })),
	});
	await userEvent.click(confirm());
	expect(await screen.findByRole("alert")).toHaveTextContent("model access changed");
	expect(adapter.save).not.toHaveBeenCalled();
	expect(adapter.share).not.toHaveBeenCalled();
	expect(adapter.makePrimary).not.toHaveBeenCalled();
});
