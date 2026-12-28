// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { type ChatGptAction, type ChatGptRequest, isChatGptAction } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import type { ChatGptProvider, ChatGptProviderAdapter } from "../features/me/components/chatgpt-provider-settings.ts";
import { useChatGptSettings } from "../features/me/components/chatgpt-provider-settings.ts";
import { ChatGptProxy } from "../features/me/components/chatgpt-proxy.tsx";
import { chatGptDevice } from "./chatgpt-device.ts";
import { useChatGptProvider } from "./chatgpt-provider-native.ts";
import { DeviceModelWireRuntime } from "./device-model-wire-runtime.tsx";

const context = { ownerId: "member", deviceId: "desktop", sessionId: "session" };
const request = vi.fn(async (..._args: unknown[]) => ({}));
const send = vi.fn();
let receive = (_event: unknown) => {};
const data = {
	client: { request },
	api: {},
	realtime: {
		status: "open",
		send,
		subscribe: () => () => {},
		subscribeEvents: (cb: typeof receive) => {
			receive = cb;
			return () => {};
		},
	},
};
const invoke = vi.fn();
const mutation = { mutateAsync: vi.fn() };
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("./local-files.ts", () => ({ useLocalFilesContext: () => context, localFilesSupported: () => true }));
vi.mock("@yonder/ui-data", () => ({
	useData: () => data,
	useProviderActions: () => ({ setDefaultOrder: mutation }),
	useSceneActions: () => ({ save: mutation }),
}));

function event(action: ChatGptAction): ChatGptRequest {
	return {
		type: "device_model.chatgpt",
		deviceId: context.deviceId,
		requestId: crypto.randomUUID(),
		expiresAt: new Date(Date.now() + 25_000).toISOString(),
		action,
	};
}
const address = "http://localhost:7890";
test("a desktop with no endpoints can test and store the first proxy through its own session", async () => {
	let proxy: string | null = null;
	invoke.mockImplementation(async (name, args) => {
		expect(args.context).toEqual(context);
		if (name === "device_model_ready") return [];
		if (name === "chatgpt_provider_proxy_read") return proxy;
		if (name === "chatgpt_provider_proxy_save") proxy = args.proxy;
		return null;
	});
	const view = render(<DeviceModelWireRuntime />);
	await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "device_model.ready", chatgpt: true, endpoints: [] }));
	const message = event({ operation: "proxy_save", proxy: address });
	receive(message);
	await waitFor(() =>
		expect(request).toHaveBeenCalledWith(
			`/v1/device-model/requests/${message.requestId}/chatgpt`,
			expect.objectContaining({ body: { ok: true, proxy: address, provider: null } }),
		),
	);
	expect(invoke.mock.calls.map(([name]) => name).filter((name) => name.includes("_proxy_"))).toEqual([
		"chatgpt_provider_proxy_test",
		"chatgpt_provider_proxy_save",
		"chatgpt_provider_proxy_read",
	]);
	view.unmount();
});

const accountId = "abc";
const model = "new-model";
function fixture() {
	const provider: ChatGptProvider = {
		name: "Personal",
		note: "local",
		saved: true,
		selectedAccountId: accountId,
		selectedModel: "old",
		accounts: [
			{
				id: accountId,
				status: "connected",
				email: "private@example.test",
				botEndpointId: "secret",
				models: [{ id: model, label: "New", efforts: ["high"] }],
				modelEfforts: { [model]: "high" },
			},
		],
	};
	const post = vi.fn(async (..._args: unknown[]) => {});
	const adapter = {
		scope: "member:desktop:session",
		read: vi.fn(async () => provider),
		proxy: { read: vi.fn(async () => address), test: vi.fn(async () => {}), save: vi.fn(async () => {}) },
		authorize: vi.fn(async () => provider),
		cancel: vi.fn(async () => {}),
		subscribe: () => () => {},
		save: vi.fn(async () => provider),
		setEffort: vi.fn(async () => provider),
		share: vi.fn(async () => provider),
		makePrimary: vi.fn(async () => {}),
		test: vi.fn(async () => ({ text: "private-response" })),
		quota: vi.fn(async () => ({ windows: [], unlimited: true, private: "secret" })),
		models: vi.fn(async () => provider),
		disconnect: vi.fn(async () => provider),
		remove: vi.fn(async () => {}),
	} satisfies ChatGptProviderAdapter;
	const device = chatGptDevice(context, adapter, post);
	if (!device) throw Error("missing device");
	const run = (action: ChatGptAction) => device.run(event(action));
	return { adapter, device, run, post };
}
test("rejects unscoped, expired, replayed and non-whitelisted commands", async () => {
	const { adapter, device, post } = fixture();
	expect(chatGptDevice({ ...context, sessionId: "other" }, adapter, post)).toBeUndefined();
	const command = event({ operation: "delete" });
	await device.run({ ...command, deviceId: "other" });
	await device.run({ ...command, expiresAt: new Date(0).toISOString() });
	await device.run({ ...command, requestId: "../id" });
	expect(adapter.read).not.toHaveBeenCalled();
	for (const action of [
		{ operation: "read", token: "secret" },
		{ operation: "invoke" },
		{ operation: "share", accountId },
		{ operation: "proxy_save", proxy: "http://example.test:123" },
		{ operation: "proxy_save", proxy: "http://127.0.0.1:65536" },
		{ operation: "proxy_save" },
		{ operation: "effort", accountId, model },
	])
		expect(isChatGptAction(action)).toBe(false);
	await device.run(command);
	await device.run(command);
	expect(adapter.remove).toHaveBeenCalledTimes(1);
});
test("failed probes preserve the old proxy and native exceptions stay local", async () => {
	const { adapter, run, post } = fixture();
	adapter.proxy.test.mockRejectedValueOnce(new Error("private-error"));
	await run({ operation: "proxy_save", proxy: "http://127.0.0.1:123" });
	expect(adapter.proxy.save).not.toHaveBeenCalled();
	expect(post.mock.calls[0]?.[1]).toEqual({ ok: false, error: "failed" });
	await run({ operation: "proxy_test", proxy: address });
	await run({ operation: "proxy_save", proxy: null });
	expect(adapter.proxy.save).toHaveBeenCalledWith(null);
	expect(adapter.proxy.test).toHaveBeenCalledTimes(2);
});
test("account operations use the local adapter and project only settings and quota", async () => {
	const { adapter, run, post } = fixture();
	await run({ operation: "read" });
	await run({ operation: "authorize", name: "New", note: null });
	await run({ operation: "authorize", accountId });
	expect(adapter.authorize).toHaveBeenCalledWith(undefined, { name: "New", note: null });
	expect(adapter.authorize).toHaveBeenCalledWith(accountId, { name: "Personal", note: "local" });
	await run({ operation: "save", note: null, model });
	expect(adapter.save).toHaveBeenCalledWith({
		name: "Personal",
		note: null,
		selectedAccountId: accountId,
		selectedModel: model,
	});
	await run({ operation: "models", accountId });
	expect(adapter.models).toHaveBeenCalledWith(accountId);
	await run({ operation: "effort", accountId, model, effort: null });
	expect(adapter.setEffort).toHaveBeenCalledWith(accountId, model, null);
	await run({ operation: "quota", accountId });
	expect(post.mock.calls.at(-1)?.[1]).toMatchObject({
		ok: true,
		quota: { credits: null, unlimited: true, windows: [] },
	});
	await run({ operation: "test", accountId, model });
	expect(adapter.share).not.toHaveBeenCalled();
	await run({ operation: "share", accountId, model: null });
	expect(adapter.share).toHaveBeenCalledWith(accountId, null);
	await run({ operation: "disconnect", accountId });
	expect(adapter.disconnect).toHaveBeenCalledWith(accountId);
	expect(JSON.stringify(post.mock.calls)).not.toMatch(/private|secret|email|botEndpointId/);
});
test("only a successful model test can change selection, sharing and primary order", async () => {
	const { adapter, run } = fixture();
	const action = { operation: "primary" as const, accountId, model };
	adapter.test.mockResolvedValueOnce({ text: " " });
	await run(action);
	expect(adapter.save).not.toHaveBeenCalled();
	expect(adapter.share).not.toHaveBeenCalled();
	expect(adapter.makePrimary).not.toHaveBeenCalled();
	await run(action);
	expect(adapter.test).toHaveBeenCalledBefore(adapter.save);
	expect(adapter.save).toHaveBeenCalledBefore(adapter.share);
	expect(adapter.share).toHaveBeenCalledBefore(adapter.makePrimary);
	expect(adapter.makePrimary).toHaveBeenCalledWith(accountId, model, expect.any(AbortSignal));
});
test("loss of this session cancels authorization without refreshing models or posting a stale receipt", async () => {
	const { adapter, run, device, post } = fixture();
	const previous = await adapter.read();
	adapter.authorize.mockImplementationOnce(async () => {
		device.cancel();
		return previous;
	});
	await run({ operation: "authorize" });
	expect(adapter.cancel).toHaveBeenCalledOnce();
	expect(adapter.models).not.toHaveBeenCalled();
	expect(post).not.toHaveBeenCalled();
});
test("a cancelled probe or paid test cannot apply settings after the request ends", async () => {
	const { adapter, run, device, post } = fixture();
	adapter.proxy.test.mockImplementationOnce(async () => device.cancel());
	await run({ operation: "proxy_save", proxy: address });
	adapter.test.mockImplementationOnce(async () => {
		device.cancel();
		return { text: "OK" };
	});
	await run({ operation: "primary", accountId, model });
	expect(adapter.proxy.save).not.toHaveBeenCalled();
	expect(adapter.save).not.toHaveBeenCalled();
	expect(adapter.share).not.toHaveBeenCalled();
	expect(adapter.makePrimary).not.toHaveBeenCalled();
	expect(post).not.toHaveBeenCalled();
});
test("a Bot proxy change reaches the open editor and preserves an in-progress edit", async () => {
	let proxy: string | null = null;
	invoke.mockImplementation(async (name, args) => {
		if (name === "chatgpt_provider_proxy_read") return proxy;
		if (name === "chatgpt_provider_proxy_save") proxy = args.proxy;
		return null;
	});
	const hook = renderHook(() => useChatGptProvider());
	const adapter = hook.result.current;
	if (!adapter?.proxy) throw Error("adapter missing");
	const device = chatGptDevice(context, adapter, async () => {});
	const view = render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ChatGptProxy
				proxy={adapter.proxy}
				subscribe={adapter.subscribe}
				disabled={false}
				onSaved={vi.fn()}
				onDirtyChange={vi.fn()}
			/>
		</I18nextProvider>,
	);
	await view.findByText("默认网络");
	await act(async () => device?.run(event({ operation: "proxy_save", proxy: address })));
	fireEvent.click(view.getByText(address));
	const input = view.getByLabelText("代理地址") as HTMLInputElement;
	expect(input.value).toBe(address);
	fireEvent.change(input, { target: { value: "http://localhost:8787" } });
	await act(async () => device?.run(event({ operation: "proxy_save", proxy: null })));
	expect(input.value).toBe("http://localhost:8787");
	fireEvent.click(view.getByText("取消"));
	fireEvent.click(view.getByText("默认网络"));
	expect((view.getByLabelText("代理地址") as HTMLInputElement).value).toBe("");
	view.unmount();
	hook.unmount();
});
test("an open editor tracks authorized accounts and Bot changes without losing a draft note", async () => {
	const { adapter } = fixture();
	const authorized = await adapter.read();
	const hook = renderHook(
		(provider: ChatGptProvider | null) => useChatGptSettings(adapter, provider, vi.fn(), { current: true }),
		{ initialProps: null as ChatGptProvider | null },
	);
	hook.rerender(authorized);
	expect(hook.result.current.draft.selectedAccountId).toBe(accountId);
	act(() => hook.result.current.setDraft({ ...hook.result.current.draft, note: "draft" }));
	hook.rerender({ ...authorized, name: "Changed", selectedModel: model });
	expect(hook.result.current.draft).toMatchObject({ name: "Changed", note: "draft", selectedModel: model });
	expect(hook.result.current.dirty).toBe(true);
	hook.unmount();
});
