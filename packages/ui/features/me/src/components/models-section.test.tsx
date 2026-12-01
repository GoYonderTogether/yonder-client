// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ApiError } from "@yonder/ui-data";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { ChatGptProvider, ChatGptProviderAdapter } from "./chatgpt-provider-settings.ts";

const setDefault = vi.hoisted(() => vi.fn());
const chooseModel = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const providerData = vi.hoisted(() => ({
	items: [
		{
			id: "platform",
			scope: "platform",
			name: "RightCode",
			baseUrl: "https://upstream.example.org",
			protocol: "openai-chat",
			note: "private platform note",
			website: "https://vendor.example.org",
			models: ["glm-5.3-flash", "another-model"],
			enabled: true,
			keyConfigured: true,
			isDefault: true,
			origin: "cloud",
		},
	],
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({
		data: {
			// A stale response from an older server must not expose platform details either.
			items: [
				...providerData.items,
				{
					id: "user",
					scope: "user",
					name: "Personal provider",
					baseUrl: "https://personal.example.net",
					protocol: "openai-chat",
					models: ["personal-model", "personal-model-cheap"],
					defaultModel: "personal-model-cheap",
					enabled: true,
					keyConfigured: true,
					isDefault: false,
					origin: "cloud",
				},
			],
			platformModels: [
				{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true },
				{
					id: "mdl-deepseek",
					providerId: "platform-2",
					name: "DeepSeek-V4.1-Flash-1017",
					enabled: true,
					isDefault: false,
				},
			],
		},
	}),
	useDevices: () => ({ data: { items: [] } }),
	useProviderActions: () => ({
		setDefault: { mutate: setDefault, isPending: false, isError: false, isSuccess: false },
		chooseProviderModel: { mutate: chooseModel, isPending: false, isError: false, isSuccess: false },
		remove: { mutate: remove, isPending: false, isError: false, error: null },
		test: {},
	}),
	useProviderReferences: () => ({
		data: { references: { scenes: [], bots: [], taskSessions: [] } },
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	}),
	useSceneModels: () => ({
		data: {
			scenes: [
				{
					scene: "chat",
					choice: null,
					payer: "platform",
					effective: { providerId: "p", model: "标准", payer: "platform" },
				},
				{
					scene: "task",
					choice: null,
					payer: "platform",
					effective: { providerId: "p", model: "标准", payer: "platform" },
				},
				{
					scene: "schedule",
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
					choice: null,
					payer: "platform",
					effective: { providerId: "p", model: "标准", payer: "platform" },
				},
			],
		},
		isError: false,
	}),
}));

import { ModelsSection } from "./models-section.tsx";

function show(
	locale: Locale = "en",
	page: string | null = null,
	onOpenPage = vi.fn(),
	chatGptProvider?: ChatGptProviderAdapter,
) {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<ModelsSection page={page} onOpenPage={onOpenPage} chatGptProvider={chatGptProvider} />
		</I18nextProvider>,
	);
}

test.each([
	["zh-CN", "编辑供应商", "搜索模型或供应商", "兜底模型", "按场景选择"],
	["en", "Edit provider", "Search models or providers", "Fallback model", "By scene"],
] as const)(
	"leads with the fallback and the five scenes, without vendor metadata, in %s",
	(locale, edit, searchLabel, fallbackTitle, scenesTitle) => {
		show(locale);
		const search = screen.getByRole("searchbox", { name: searchLabel });
		expect(search).toBeVisible();
		expect(search).toHaveAttribute("placeholder", searchLabel);
		expect(screen.getByText(fallbackTitle)).toBeVisible();
		expect(screen.getByText(scenesTitle)).toBeVisible();
		const userRow = screen.getByText("Personal provider", { selector: "p, p *" }).closest("li");
		if (!userRow) throw new Error("provider row missing");
		expect(screen.getByRole("radio", { name: "DeepSeek-V4.1-Flash-1017" })).toBeVisible();
		expect(
			screen.queryByText(
				/RightCode|upstream\.example|vendor\.example|private platform|another-model|平台供应商|Platform provider/,
			),
		).toBeNull();
		expect(within(userRow).queryByText("https://personal.example.net")).toBeNull();
		expect(within(userRow).getByRole("radio", { name: "personal-model" })).toBeVisible();
		expect(within(userRow).getByRole("button", { name: edit })).toBeVisible();
	},
);

test("searches the person's own providers, without searching hidden vendor metadata", async () => {
	show();
	const user = userEvent.setup();
	const search = screen.getByRole("searchbox");
	await user.type(search, "personal-model");
	expect(screen.getByText("Personal provider", { selector: "p, p *" })).toBeVisible();
	await user.clear(search);
	await user.type(search, "RightCode");
	expect(screen.getByText("No matching models or custom providers")).toBeVisible();
});

test.each(["edit-platform", "duplicate-platform"])("blocks platform metadata through legacy %s deep links", (page) => {
	show("en", page);
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(screen.queryByDisplayValue("RightCode")).toBeNull();
	expect(screen.getByRole("status")).toBeVisible();
});

test("retains the custom provider editing action", async () => {
	const onOpenPage = vi.fn();
	show("en", null, onOpenPage);
	await userEvent.click(screen.getByRole("button", { name: "Edit provider" }));
	expect(onOpenPage).toHaveBeenCalledWith("edit-user");
});

test("a scene row opens that scene's own page", async () => {
	const onOpenPage = vi.fn();
	show("en", null, onOpenPage);
	await userEvent.click(screen.getByText("Memory"));
	expect(onOpenPage).toHaveBeenCalledWith("scene-memory");
});

test("provider actions open outside the clipped list and return focus on Escape", async () => {
	const onOpenPage = vi.fn();
	const user = userEvent.setup();
	show("en", null, onOpenPage);
	const trigger = screen.getByRole("button", { name: "More actions" });
	await user.click(trigger);
	const dialog = screen.getByRole("dialog", { name: "Personal provider" });
	expect(dialog.closest("ul")).toBeNull();
	expect(within(dialog).getByRole("button", { name: "Test connection" })).toBeVisible();
	expect(within(dialog).getByRole("button", { name: "Delete provider" })).toBeEnabled();
	await user.keyboard("{Escape}");
	expect(trigger).toHaveAttribute("aria-expanded", "false");
	expect(trigger).toHaveFocus();
	await user.keyboard("{Enter}");
	await user.click(
		within(screen.getByRole("dialog", { name: "Personal provider" })).getByRole("button", { name: "Duplicate" }),
	);
	expect(onOpenPage).toHaveBeenCalledWith("duplicate-user");
});

test("picking a model row chooses that model, never the provider or its first model", async () => {
	show("en");
	const row = screen.getByText("Personal provider", { selector: "p, p *" }).closest("li");
	if (!row) throw new Error("provider row missing");
	await userEvent.click(within(row as HTMLElement).getByRole("radio", { name: "personal-model-cheap" }));
	expect(chooseModel).toHaveBeenCalledWith({ id: "user", model: "personal-model-cheap" });
});

test("the fallback list names platform models by their display name, then the person's providers", () => {
	show("en");
	const fallback = screen.getByText("Fallback model").closest("section") ?? document.body;
	const radios = within(fallback as HTMLElement).getAllByRole("radio");
	expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
		"glm-5.3-flash",
		"DeepSeek-V4.1-Flash-1017",
		"Personal provider",
	]);
	expect(radios[0]).toBeChecked();
});

test("deleting asks first, then a 409 lists the places still using the provider", async () => {
	remove.mockReset();
	remove.mockImplementation((_id: string, { onError }: { onError: (cause: unknown) => void }) =>
		onError(
			new ApiError({
				code: "conflict_version",
				status: 409,
				message: "in use",
				details: {
					reason: JSON.stringify({ scenes: [], bots: [{ id: "bot_1", name: "Alpha" }], taskSessions: [] }),
				},
			}),
		),
	);
	const user = userEvent.setup();
	show("en");
	await user.click(screen.getByRole("button", { name: "More actions" }));
	await user.click(
		within(screen.getByRole("dialog", { name: "Personal provider" })).getByRole("button", {
			name: "Delete provider",
		}),
	);
	const confirm = screen.getByRole("dialog", { name: "Delete provider Personal provider? This cannot be undone." });
	expect(remove).not.toHaveBeenCalled();
	await user.click(within(confirm).getByRole("button", { name: "Delete provider" }));
	expect(remove).toHaveBeenCalledWith("user", expect.anything());
	expect(await screen.findByText("Cannot delete: these still use it.")).toBeVisible();
	expect(screen.getByText("Bot · Alpha")).toBeVisible();
});

test("only offers ChatGPT when a desktop adapter is present", () => {
	show("en", "add");
	expect(screen.queryByRole("button", { name: "OpenAI" })).toBeNull();
});

test("saves ChatGPT on authorization, loads models, and persists account choices without a save button", async () => {
	const first: ChatGptProvider = {
		saved: true,
		name: "OpenAI",
		note: null,
		accounts: [{ id: "one", email: "one@example.com", status: "connected", models: [] }],
		selectedAccountId: "one",
		selectedModel: null,
	};
	const second = { id: "two", email: "two@example.com", status: "connected", models: [] } as const;
	let snapshot = first;
	const authorize = vi.fn<ChatGptProviderAdapter["authorize"]>(async (_accountId, details) => {
		snapshot = { ...snapshot, ...details, accounts: [...snapshot.accounts] };
		if (authorize.mock.calls.length === 2) snapshot.accounts.push({ ...second, models: [] });
		return snapshot;
	});
	let finishModels = () => {};
	const initialModels = new Promise<void>((resolve) => {
		finishModels = resolve;
	});
	const models = vi.fn<ChatGptProviderAdapter["models"]>(async (id) => {
		if (id === "one") await initialModels;
		snapshot = {
			...snapshot,
			accounts: snapshot.accounts.map((account) =>
				account.id === id
					? {
							...account,
							models:
								id === "one"
									? [{ id: "gpt-one", label: "One" }]
									: [
											{ id: "gpt-two", label: "Two" },
											{ id: "gpt-alt", label: "Alternate" },
										],
							status: id === "one" ? "connected" : "usage_limit",
						}
					: account,
			),
			selectedModel: id === "one" ? "gpt-one" : snapshot.selectedModel,
		};
		return snapshot;
	});
	const save = vi.fn<ChatGptProviderAdapter["save"]>(async (settings) => {
		snapshot = { ...snapshot, ...settings };
		return snapshot;
	});
	const tryModel = vi.fn<ChatGptProviderAdapter["test"]>(async () => {
		snapshot = { ...snapshot, accounts: snapshot.accounts.map((account) => ({ ...account, status: "connected" })) };
		return { text: "Ready" };
	});
	show("en", "add-openai", vi.fn(), {
		scope: "device",
		read: vi.fn<ChatGptProviderAdapter["read"]>(async () => snapshot).mockResolvedValueOnce(null),
		subscribe: () => () => {},
		authorize,
		cancel: vi.fn(),
		save,
		disconnect: vi.fn(),
		test: tryModel,
		models,
		remove: vi.fn(),
		openUsage: vi.fn(),
	});
	const user = userEvent.setup();
	await user.type(await screen.findByRole("textbox", { name: "Note" }), " Personal ");
	await user.click(await screen.findByRole("button", { name: "Continue with ChatGPT" }));
	await screen.findByRole("button", { name: /one@example\.com.*Connected/ });
	await waitFor(() => expect(models).toHaveBeenCalledWith("one"));
	expect(authorize).toHaveBeenCalledWith(undefined, { name: "OpenAI", note: "Personal" });
	expect(screen.getByRole("status")).toHaveTextContent("Loading");
	expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
	expect(screen.queryByRole("button", { name: "Get models" })).toBeNull();
	expect(save).not.toHaveBeenCalled();
	finishModels();
	await screen.findByRole("button", { name: "Try it" });
	await user.click(await screen.findByRole("button", { name: "Add ChatGPT account" }));
	const target = await screen.findByRole("button", { name: /two@example\.com/ });
	await waitFor(() => expect(target).toBeEnabled());
	expect(models).toHaveBeenCalledWith("two");
	await user.click(target);
	await waitFor(() =>
		expect(save).toHaveBeenCalledWith({
			name: "OpenAI",
			note: "Personal",
			selectedAccountId: "two",
			selectedModel: "gpt-two",
		}),
	);
	expect(screen.getByRole("button", { name: /two@example\.com/ })).toHaveAttribute("aria-current", "true");
	expect(await screen.findByText("Usage limit reached")).toBeVisible();
	await user.click(screen.getByRole("button", { name: /^Model.*Two/ }));
	await user.click(await screen.findByRole("option", { name: "Alternate" }));
	await waitFor(() =>
		expect(save).toHaveBeenLastCalledWith({
			name: "OpenAI",
			note: "Personal",
			selectedAccountId: "two",
			selectedModel: "gpt-alt",
		}),
	);
	await user.click(screen.getByRole("button", { name: "Try it" }));
	const dialog = screen.getByRole("dialog");
	await user.click(within(dialog).getByRole("button", { name: "Try it" }));
	await waitFor(() => expect(tryModel).toHaveBeenCalledWith("two", "gpt-alt"));
	expect(await screen.findByText("Ready")).toBeVisible();
	expect(screen.queryByText("Usage limit reached")).toBeNull();
	const note = screen.getByRole("textbox", { name: "Note" });
	await user.clear(note);
	await user.type(note, "Updated");
	await user.tab();
	await waitFor(() =>
		expect(save).toHaveBeenLastCalledWith({
			name: "OpenAI",
			note: "Updated",
			selectedAccountId: "two",
			selectedModel: "gpt-alt",
		}),
	);
	expect(save).toHaveBeenCalledTimes(3);
	expect(chooseModel).not.toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-alt" }));
});

test("reopening a connected ChatGPT account loads a missing catalog and offers one retry after failure", async () => {
	const current: ChatGptProvider = {
		saved: true,
		name: "OpenAI",
		note: null,
		accounts: [{ id: "one", email: "one@example.com", status: "connected", models: [] }],
		selectedAccountId: "one",
		selectedModel: null,
	};
	const models = vi
		.fn<ChatGptProviderAdapter["models"]>()
		.mockRejectedValueOnce("network_error")
		.mockResolvedValueOnce({
			...current,
			accounts: [
				{ id: "one", email: "one@example.com", status: "connected", models: [{ id: "gpt-one", label: "One" }] },
			],
			selectedModel: "gpt-one",
		});
	const save = vi.fn();
	show("en", "edit-openai", vi.fn(), {
		scope: "device",
		read: vi.fn().mockResolvedValue(current),
		subscribe: () => () => {},
		authorize: vi.fn(),
		cancel: vi.fn(),
		save,
		disconnect: vi.fn(),
		test: vi.fn(),
		models,
		remove: vi.fn(),
		openUsage: vi.fn(),
	});
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach OpenAI");
	expect(screen.getByRole("button", { name: /one@example\.com.*Connected/ })).toBeVisible();
	expect(models).toHaveBeenCalledTimes(1);
	await userEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(await screen.findByRole("button", { name: "Try it" })).toBeEnabled();
	expect(models).toHaveBeenCalledTimes(2);
	expect(save).not.toHaveBeenCalled();
});
