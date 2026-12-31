// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { ApiError } from "@yonder/ui-data";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { ChatGptProvider, ChatGptProviderAdapter } from "./chatgpt-provider-settings.ts";

const policy = vi.hoisted(() => ({
	data: null as import("@yonder/protocol").ModelPolicySnapshot | null,
	mutate: vi.fn(),
	mutateAsync: vi.fn().mockResolvedValue(undefined),
	error: null as Error | null,
}));
const setDefault = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const checkConnection = vi.hoisted(() => vi.fn());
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
	useModelPolicy: () => ({ data: policy.data }),
	useSaveModelPolicy: () => ({ ...policy, isError: !!policy.error }),
	useProviderActivity: () => ({}),
	useProviderTest: () => ({ mutateAsync: vi.fn() }),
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
					modelChoices: { "personal-model": "mdl_personal_standard", "personal-model-cheap": "mdl_personal_cheap" },
					metadata: { "personal-model-cheap": { name: "Personal Flash" } },
					enabled: true,
					keyConfigured: true,
					isDefault: false,
					origin: "cloud",
				},
			],
			...(policy.data ? { subtaskModelOrder: null, baselineChoice: "mdl-glm", modelOrder: null } : {}),
			platformModels: [
				{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true, multiplier: 1 },
				{
					id: "mdl-deepseek",
					providerId: "platform-2",
					name: "DeepSeek-V4.1-Flash-1017",
					enabled: true,
					isDefault: false,
					multiplier: 1,
				},
			],
		},
	}),
	useDevices: () => ({ data: { items: [] } }),
	useProviderActions: () => ({
		setDefault: { mutate: setDefault, isPending: false, isError: false, isSuccess: false },
		remove: { mutate: remove, reset: vi.fn(), isPending: false, isError: false, error: null },
		test: { mutateAsync: checkConnection },
	}),
	useProviderReferences: () => ({
		data: { references: { scenes: [], bots: [], taskSessions: [] } },
		isLoading: false,
		isError: false,
		refetch: vi.fn(),
	}),
	useSceneModels: () => ({
		data: {
			scenes: ["chat", "task", "schedule", "memory", "proactive"].map((scene) => ({
				scene,
				choice: null,
				payer: "platform",
				effective: { providerId: "p", model: "Standard", payer: "platform" },
			})),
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

test.each(["zh-CN", "en"] as const)("the model home is a set of navigation rows in %s", async (locale) => {
	show(locale);
	const { t } = createI18n(locale);
	expect(screen.getByRole("button", { name: new RegExp(t("models.fallbackTitle")) })).toBeVisible();
	expect(screen.queryByRole("heading", { name: t("models.scenesTitle") })).toBeNull();
	await userEvent.click(screen.getByRole("button", { name: t("models.advanced") }));
	expect(screen.getByRole("heading", { name: t("models.scenesTitle") })).toBeVisible();
	expect(screen.getByRole("button", { name: t("models.suppliers") })).toBeVisible();
	expect(screen.queryByRole("searchbox")).toBeNull();
	expect(screen.queryByRole("radio")).toBeNull();
});

test("searches the person's own providers, without searching hidden vendor metadata", async () => {
	show("en", "suppliers");
	const user = userEvent.setup();
	const search = screen.getByRole("searchbox", { name: "Search models or providers" });
	expect(search).toHaveAttribute("placeholder", "Search models or providers");
	await user.type(search, "personal-model");
	const row = screen.getByText("Personal provider").closest("li");
	if (!row) throw new Error("provider row missing");
	expect(within(row).getByText("personal-model-cheap")).toBeVisible();
	const edit = within(row).getByRole("button", { name: "Edit provider", description: "Personal provider" });
	expect(edit).toHaveAttribute("data-list-row");
	expect(within(row).getByRole("button", { name: "More actions" }).parentElement).toBe(edit.parentElement);
	expect(within(row).queryByText("https://personal.example.net")).toBeNull();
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
	show("en", "suppliers", onOpenPage);
	await userEvent.click(screen.getByRole("button", { name: "Edit provider" }));
	expect(onOpenPage).toHaveBeenCalledWith("edit-user");
});

test("a scene row opens that scene's own page", async () => {
	const onOpenPage = vi.fn();
	show("en", null, onOpenPage);
	await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
	await userEvent.click(screen.getByText("Memory"));
	expect(onOpenPage).toHaveBeenCalledWith("scene-memory");
});

test("provider actions open outside the clipped list and return focus on Escape", async () => {
	const onOpenPage = vi.fn();
	const user = userEvent.setup();
	show("en", "suppliers", onOpenPage);
	const trigger = screen.getByRole("button", { name: "More actions" });
	await user.click(trigger);
	const dialog = screen.getByRole("menu", { name: "More actions" });
	expect(dialog.closest("ul")).toBeNull();
	expect(within(dialog).getByRole("menuitem", { name: "Test connection" })).toBeVisible();
	expect(within(dialog).getByRole("menuitem", { name: "Delete provider" })).toBeEnabled();
	await user.keyboard("{Escape}");
	expect(trigger).toHaveAttribute("aria-expanded", "false");
	expect(trigger).toHaveFocus();
	await user.keyboard("{Enter}");
	await user.click(
		within(screen.getByRole("menu", { name: "More actions" })).getByRole("menuitem", { name: "Duplicate" }),
	);
	expect(onOpenPage).toHaveBeenCalledWith("duplicate-user");
});

test("the global picker saves the exact model and distinguishes platform quota and own billing", async () => {
	show("en", "default");
	expect(screen.getByRole("radio", { name: "Yonder Auto" })).toBeChecked();
	expect(screen.getAllByText("Platform quota")).toHaveLength(1);
	expect(screen.queryByText(/1×|glm-5.3-flash|DeepSeek/)).toBeNull();
	expect(screen.queryByText(/RightCode|upstream\.example|vendor\.example/)).toBeNull();
	const personal = screen.getByRole("radio", { name: "Personal Flash" });
	expect(personal).toHaveAccessibleDescription("Personal provider · You pay your provider for inference. Your own");
	await userEvent.click(personal);
	expect(setDefault).toHaveBeenCalledWith(
		"mdl_personal_cheap",
		expect.objectContaining({ onSuccess: expect.any(Function) }),
	);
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
	show("en", "suppliers");
	await user.click(screen.getByRole("button", { name: "More actions" }));
	await user.click(
		within(screen.getByRole("menu", { name: "More actions" })).getByRole("menuitem", {
			name: "Delete provider",
		}),
	);
	const confirm = screen.getByRole("dialog", { name: "Delete “Personal provider”?" });
	expect(remove).not.toHaveBeenCalled();
	await user.click(within(confirm).getByRole("button", { name: "Delete" }));
	expect(remove).toHaveBeenCalledWith("user", expect.anything());
	const conflict = await screen.findByRole("dialog", { name: "Personal provider" });
	expect(within(conflict).getByRole("alert")).toHaveTextContent("Cannot delete: these still use it.");
	expect(within(conflict).getByText("Assistant · Alpha")).toBeVisible();
	await user.click(within(conflict).getByRole("button", { name: "Close" }));
	expect(conflict).not.toBeInTheDocument();
});

test("only offers ChatGPT in the providers list with a desktop adapter", async () => {
	const adapter: ChatGptProviderAdapter = {
		scope: "device",
		read: vi.fn().mockResolvedValue(null),
		subscribe: () => () => {},
		authorize: vi.fn(),
		cancel: vi.fn(),
		save: vi.fn(),
		disconnect: vi.fn(),
		test: vi.fn(),
		models: vi.fn(),
		remove: vi.fn(),
		quota: vi.fn(),
	};
	const onOpenPage = vi.fn();
	const connect = { name: /^Connect ChatGPT/ };
	const home = show("en", null, onOpenPage, adapter);
	expect(screen.queryByRole("button", connect)).toBeNull();
	await userEvent.click(screen.getByRole("button", { name: "My providers and devices" }));
	expect(onOpenPage).toHaveBeenCalledWith("suppliers");
	home.unmount();
	const web = show("en", "suppliers");
	expect(screen.queryByRole("button", connect)).toBeNull();
	web.unmount();
	show("en", "suppliers", onOpenPage, adapter);
	await userEvent.click(await screen.findByRole("button", connect));
	expect(onOpenPage).toHaveBeenLastCalledWith("add-openai");
	await userEvent.type(screen.getByRole("searchbox"), "personal");
	expect(screen.queryByRole("button", connect)).toBeNull();
});

test("add opens an empty editor directly and applies presets in place", async () => {
	const onOpenPage = vi.fn();
	show("en", "add", onOpenPage);
	expect(screen.queryByRole("heading", { name: "Choose provider" })).toBeNull();
	expect(screen.getByRole("radio", { name: "Custom" })).toBeChecked();
	expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
	await userEvent.click(screen.getByRole("radio", { name: "DeepSeek" }));
	expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("DeepSeek");
	expect(screen.getByRole("textbox", { name: "Request URL" })).toHaveValue("https://api.deepseek.com");
	expect(screen.getByRole("textbox", { name: "Request model" })).toHaveValue("deepseek-flash");
	expect(screen.getByRole("link", { name: "Get API key" })).toHaveAttribute(
		"href",
		"https://platform.deepseek.com/api_keys",
	);
	expect(onOpenPage).not.toHaveBeenCalled();
});

test("duplicating keeps the original provider's models without offering presets", () => {
	show("en", "duplicate-user");
	expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Personal provider copy");
	expect(screen.getAllByRole("textbox", { name: "Request model" })).toHaveLength(2);
	expect(screen.queryByRole("radiogroup", { name: "Provider preset" })).toBeNull();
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
	const share = vi.fn(async (accountId: string, model: string | null) => {
		snapshot = {
			...snapshot,
			accounts: snapshot.accounts.map((account) =>
				account.id === accountId ? { ...account, botModel: model } : account,
			),
		};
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
		share,
		test: tryModel,
		models,
		remove: vi.fn(),
		quota: vi.fn().mockResolvedValue({ windows: [], unlimited: true }),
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
	const toggle = () => screen.getByRole("switch", { name: "Allow assistant access" });
	expect(toggle()).not.toBeChecked();
	expect(share).not.toHaveBeenCalled();
	await user.click(toggle());
	await waitFor(() => expect(toggle()).toBeChecked());
	expect(share).toHaveBeenCalledWith("one", "gpt-one");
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
	expect(toggle()).not.toBeChecked();
	expect(share).toHaveBeenCalledTimes(1);
	await user.click(toggle());
	await waitFor(() => expect(toggle()).toBeChecked());
	expect(share).toHaveBeenLastCalledWith("two", "gpt-alt");
	expect(screen.getByText("ChatGPT 1 · gpt-one")).toBeVisible();
	expect(screen.getByText("ChatGPT 2 · gpt-alt")).toBeVisible();
	await user.click(toggle());
	await waitFor(() => expect(toggle()).not.toBeChecked());
	expect(share).toHaveBeenLastCalledWith("two", null);
	expect(screen.getByText("ChatGPT 1 · gpt-one")).toBeVisible();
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
		quota: vi.fn().mockResolvedValue({ windows: [], unlimited: true }),
	});
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach OpenAI");
	expect(screen.getByRole("button", { name: /one@example\.com.*Connected/ })).toBeVisible();
	expect(models).toHaveBeenCalledTimes(1);
	await userEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect(await screen.findByRole("button", { name: "Try it" })).toBeEnabled();
	expect(models).toHaveBeenCalledTimes(2);
	expect(save).not.toHaveBeenCalled();
});

test("a legacy account signs in once before fetching models or subscription usage", async () => {
	const old: ChatGptProvider = {
		saved: true,
		name: "OpenAI",
		note: "Personal",
		selectedAccountId: "one",
		selectedModel: null,
		accounts: [{ id: "one", email: "one@example.com", status: "needs_reauth", models: [] }],
	};
	const active: ChatGptProvider = {
		...old,
		accounts: old.accounts.map((account) => ({ ...account, status: "connected" })),
	};
	const authorize = vi.fn().mockResolvedValue(active);
	const models = vi.fn().mockResolvedValue({
		...active,
		accounts: [{ ...active.accounts[0], models: [{ id: "gpt-one", label: "One" }] }],
		selectedModel: "gpt-one",
	});
	const quota = vi
		.fn()
		.mockRejectedValueOnce("rate_limited")
		.mockRejectedValueOnce(new Error("private upstream error"));
	show("en", "edit-openai", vi.fn(), {
		scope: "legacy",
		read: vi.fn().mockResolvedValue(old),
		subscribe: () => () => {},
		authorize,
		cancel: vi.fn(),
		save: vi.fn(),
		disconnect: vi.fn(),
		test: vi.fn(),
		models,
		remove: vi.fn(),
		quota,
	});
	const login = await screen.findByRole("button", { name: /one@example\.com.*Sign in again/ });
	expect(models).not.toHaveBeenCalled();
	expect(screen.queryByRole("button", { name: "Refresh subscription usage" })).toBeNull();
	expect(quota).not.toHaveBeenCalled();
	await userEvent.click(login);
	expect(await screen.findByRole("button", { name: "Try it" })).toBeEnabled();
	expect(authorize).toHaveBeenCalledWith("one", { name: "OpenAI", note: "Personal" });
	expect(models).toHaveBeenCalledTimes(1);
	const check = screen.getByRole("button", { name: "Refresh subscription usage" });
	expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
	await userEvent.click(check);
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not load subscription usage");
	expect(screen.queryByText(/private upstream/)).toBeNull();
});

test("quota stays per session and account, dedupes remounts and preserves stale windows after a failed refresh", async () => {
	const current: ChatGptProvider = {
		saved: true,
		name: "OpenAI",
		note: null,
		selectedAccountId: "one",
		selectedModel: "gpt",
		accounts: ["one", "two"].map((id) => ({
			id,
			email: `${id}@example.com`,
			status: "connected",
			models: [{ id: "gpt", label: "Model" }],
		})),
	};
	const quota = vi.fn(async (accountId: string) => ({
		unlimited: false,
		credits: 50,
		windows: [{ usedPercent: accountId === "one" ? 20 : 68, windowSeconds: 18000, resetsAt: 1797284800 }],
	}));
	const adapter = {
		scope: "quota-session-1",
		read: vi.fn().mockResolvedValue(current),
		subscribe: () => () => {},
		authorize: vi.fn(),
		cancel: vi.fn(),
		save: vi.fn(),
		disconnect: vi.fn(),
		test: vi.fn(),
		models: vi.fn(),
		remove: vi.fn(),
		quota,
	};
	const onOpenPage = vi.fn();
	const list = show("en", "suppliers", onOpenPage, adapter);
	await screen.findByText("80%");
	expect(screen.queryByRole("button", { name: /^Connect ChatGPT/ })).toBeNull();
	await userEvent.click(screen.getByRole("button", { name: "Edit provider", description: "OpenAI" }));
	expect(onOpenPage).toHaveBeenCalledWith("edit-openai");
	expect(quota).toHaveBeenCalledTimes(1);
	list.unmount();
	const editor = show("en", "edit-openai", vi.fn(), adapter);
	const refresh = await screen.findByRole("button", {
		name: "Refresh subscription usage",
		description: /32% left.*Resets.*50 credits/s,
	});
	expect(quota).toHaveBeenCalledTimes(2);
	quota.mockRejectedValueOnce("network_error");
	await userEvent.click(refresh);
	expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach OpenAI");
	expect(screen.getByText("32%")).toBeVisible();
	await userEvent.click(refresh);
	expect(quota).toHaveBeenCalledTimes(3);
	expect(quota).toHaveBeenLastCalledWith("two");
	expect(adapter.save).not.toHaveBeenCalled();
	editor.unmount();
	show("en", "suppliers", vi.fn(), { ...adapter, scope: "quota-session-2" });
	await waitFor(() => expect(quota).toHaveBeenCalledTimes(4));
});

test("retrying an unavailable local provider reads it again and restores the editor", async () => {
	const read = vi.fn().mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue(null);
	const subscribe = vi.fn(() => () => {});
	show("en", "add-openai", vi.fn(), {
		scope: "device",
		read,
		subscribe,
		authorize: vi.fn(),
		cancel: vi.fn(),
		save: vi.fn(),
		disconnect: vi.fn(),
		test: vi.fn(),
		models: vi.fn(),
		remove: vi.fn(),
		quota: vi.fn(),
	});
	const retry = await screen.findByRole("button", { name: /retry|try again/i });
	expect(read).toHaveBeenCalledTimes(1);
	await userEvent.click(retry);
	expect(await screen.findByRole("textbox", { name: "Note" })).toBeVisible();
	expect(read).toHaveBeenCalledTimes(2);
	expect(subscribe).toHaveBeenCalledTimes(1);
});

test("a failed connection check belongs to its provider and a new check replaces the failure", async () => {
	checkConnection.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ok: true });
	show("en", "suppliers");
	const check = async () => {
		await userEvent.click(screen.getByRole("button", { name: "More actions" }));
		await userEvent.click(screen.getByRole("menuitem", { name: "Test connection" }));
	};
	await check();
	const row = screen.getByText("Personal provider").closest("li");
	expect(row).toContainElement(await screen.findByText("Connection failed"));
	await check();
	expect(row).toContainElement(await screen.findByText("Connection succeeded"));
	expect(screen.queryByText("Connection failed")).toBeNull();
});

test("fallback choices preserve the revision and the other permissions", async () => {
	policy.data = {
		revision: 6,
		fallback: "official",
		backgroundOrder: ["mdl_personal_cheap"],
		allowCloud: false,
		allowExtra: false,
	};
	try {
		const home = show("en");
		expect(screen.getByRole("button", { name: /Background model.*Personal Flash/ })).toBeVisible();
		home.unmount();
		show("en", "policy");
		await userEvent.click(screen.getByRole("radio", { name: "My models only" }));
		expect(policy.mutate).toHaveBeenCalledWith({ ...policy.data, fallback: "own" });
		await userEvent.click(screen.getByText("Use extra balance"));
		expect(policy.mutate).toHaveBeenCalledWith({ ...policy.data, allowExtra: true });
		expect(screen.getByText("Device models won’t switch to the cloud.")).toBeVisible();
		expect(screen.queryByRole("switch", { name: "Allow cloud fallback" })).toBeNull();
		const grant = screen.getByRole("button", { name: "Allow cloud fallback" });
		await userEvent.click(grant);
		expect(screen.getByText(/only use your base allowance/)).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(policy.mutate).not.toHaveBeenCalledWith(expect.objectContaining({ allowCloud: true }));
		await userEvent.click(grant);
		await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
		expect(policy.mutate).toHaveBeenCalledWith({ ...policy.data, allowCloud: true });
	} finally {
		policy.data = null;
	}
});
test("background order restores inheritance and reports conflicting edits", async () => {
	policy.data = {
		revision: 8,
		fallback: "pause",
		backgroundOrder: ["mdl_personal_cheap"],
		allowCloud: false,
		allowExtra: true,
	};
	policy.error = new ApiError({ status: 409, code: "conflict_version", message: "stale" });
	try {
		show("en", "background");
		expect(screen.getByRole("alert")).toHaveTextContent("Settings changed elsewhere");
		await userEvent.click(screen.getByRole("button", { name: "Follow the main model" }));
		expect(policy.mutateAsync).toHaveBeenCalledWith({ ...policy.data, backgroundOrder: null });
	} finally {
		policy.data = null;
		policy.error = null;
	}
});
