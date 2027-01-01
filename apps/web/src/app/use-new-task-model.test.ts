// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { Provider, ProviderList } from "@yonder/protocol";
import { beforeEach, expect, test, vi } from "vitest";
import type { LocalChatGptChoice } from "../lib/local-chatgpt-choices.ts";
import { useNewTaskModel } from "./use-new-task-model.ts";

const state = vi.hoisted(() => ({
	list: { items: [], platformModels: [] } as ProviderList,
	local: [] as LocalChatGptChoice[],
	notice: vi.fn(),
	run: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useProviders: () => ({ data: state.list }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../features/shared/notice.tsx", () => ({ useAppNotice: () => state.notice }));
vi.mock("../lib/local-files.ts", () => ({ localFilesSupported: () => true }));
vi.mock("../lib/local-chatgpt-choices.ts", () => ({
	useLocalChatGptChoices: (enabled: boolean) => (enabled ? state.local : []),
}));
vi.mock("../lib/local-task-result.ts", () => ({ useLocalTaskResult: () => ({}) }));
vi.mock("../lib/local-task-run.ts", () => ({ sendLocalTask: state.run }));

const context = { ownerId: "owner", deviceId: "mac", sessionId: "session" };
const account: LocalChatGptChoice = {
	id: "local:a:m",
	accountId: "a",
	modelId: "m",
	name: "Model",
	providerName: "Account A",
	source: "local",
	usable: true,
	efforts: ["low", "high"],
	nativeEfforts: { low: "low", high: "high" },
};
const approved = { ...account, grantedModelId: "m", botEndpointId: "endpoint" };
const provider: Provider = {
	id: "device",
	scope: "user",
	origin: "device",
	name: "Test",
	protocol: "openai-responses",
	deviceId: "mac",
	endpointId: "endpoint",
	deviceStatus: "online",
	keyConfigured: false,
	baseUrl: "",
	enabled: true,
	isDefault: false,
	models: ["m"],
	modelChoices: { m: "mdl" },
	metadata: { m: { name: "Model", efforts: ["medium", "high"] } },
};
beforeEach(() => {
	vi.clearAllMocks();
	state.list.items = [provider];
	state.local = [approved];
});

function setup() {
	const hook = renderHook((scope) => useNewTaskModel(true, scope.ownerId, scope), { initialProps: context });
	const current = () => hook.result.current;
	const choose = (id: string) => {
		const picker = current().picker;
		const row = picker?.choices.find((entry) => entry.id === id);
		if (!row?.usable || !picker) throw new Error("Missing choice");
		act(() => picker.onChange(row, "high"));
	};
	return { ...hook, current, choose };
}

test("only a matching grant uses the device route, with the effort levels both sides accept", () => {
	state.local.push({ ...account, id: "local:b:m", accountId: "b", providerName: "Account B" });
	const { current, choose } = setup();
	expect(current().picker?.choices).toMatchObject([
		{ id: "mdl", source: "device", providerName: "Account A", efforts: ["high"] },
		{ id: "local:b:m", source: "local", providerName: "Account B", efforts: ["low", "high"] },
	]);
	choose("mdl");
	expect(current().accepts(false)).toBe(true);
	expect(current().local).toBe(false);
	expect(current().params).toEqual({ modelChoice: "mdl", effort: "high" });
	expect(() => current().startLocal("draft")).toThrow("model_unavailable");
	choose("local:b:m");
	expect(current().accepts(false)).toBe(false);
	expect(current().accepts(true)).toBe(true);
	expect(current().params).toEqual({});
});

test.each([
	["offline", { deviceStatus: "offline" }],
	["protocol", { protocol: "openai-chat" }],
	["device", { deviceId: "other" }],
	["endpoint", { endpointId: "other" }],
	["disabled", { enabled: false }],
	["model", { models: ["other"], modelChoices: { other: "mdl" } }],
	["choice", { modelChoices: { m: "changed" } }],
	["effort", { metadata: { m: { efforts: ["low"] } } }],
] satisfies [string, Partial<Provider>][])("a changed %s never reroutes an existing draft", (_, change) => {
	const { current, choose, rerender } = setup();
	choose("mdl");
	state.list.items = [{ ...provider, ...change }];
	rerender(context);
	expect(current().accepts(true)).toBe(false);
	expect(current().params).toEqual({});
	expect(current().picker?.choices.some((choice) => choice.source === "local")).toBe(false);
	expect(state.notice).toHaveBeenCalledWith(expect.objectContaining({ key: "tasks.localModelChanged" }));
});

test("a grant appearing while typing requires a fresh choice, even after the mapping arrives", () => {
	state.local = [account];
	state.list.items = [];
	const { current, choose, rerender } = setup();
	choose(account.id);
	state.local = [approved];
	rerender(context);
	expect(current().accepts(true)).toBe(false);
	expect(() => current().startLocal("draft")).toThrow("model_unavailable");
	state.list.items = [provider];
	rerender(context);
	expect(current().accepts(true)).toBe(false);
	expect(state.run).not.toHaveBeenCalled();
	choose("mdl");
	expect(current().accepts(true)).toBe(true);
	state.local = [account];
	rerender(context);
	expect(current().accepts(true)).toBe(false);
	choose(account.id);
	expect(current().local).toBe(true);
});

test("an opaque choice ID cannot transfer a draft to another account, owner or device", () => {
	const { current, choose, rerender } = setup();
	choose("mdl");
	state.local = [{ ...approved, id: "local:b:m", accountId: "b" }];
	rerender(context);
	expect(current().accepts(true)).toBe(false);
	state.local = [account];
	rerender(context);
	choose(account.id);
	for (const scope of [
		{ ...context, ownerId: "other" },
		{ ...context, deviceId: "other" },
	]) {
		rerender(scope);
		expect(current().accepts(true)).toBe(false);
		expect(() => current().startLocal("draft")).toThrow("model_unavailable");
	}
	expect(state.run).not.toHaveBeenCalled();
});
