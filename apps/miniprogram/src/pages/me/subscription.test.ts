import { afterEach, expect, test, vi } from "vitest";
import { subscribeOnce, subscriptionSettings, subscriptionTemplate } from "./subscription";

const host = vi.hoisted(() => ({
	requestSubscribeMessage: vi.fn(),
	getSetting: vi.fn(),
	openSetting: vi.fn(),
}));
vi.mock("@tarojs/taro", () => ({ default: host }));

const id = "fixture";
afterEach(() => {
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

test("no automatic request, no entry without a configured WeChat template or on H5", () => {
	vi.stubEnv("TARO_ENV", "weapp");
	expect(subscriptionTemplate()).toBeUndefined();
	vi.stubGlobal("YONDER_MINI_SUBSCRIBE_TEMPLATE_ID", id);
	expect(subscriptionTemplate()).toBe(id);
	vi.stubEnv("TARO_ENV", "h5");
	expect(subscriptionTemplate()).toBeUndefined();
	expect(host.requestSubscribeMessage).not.toHaveBeenCalled();
});

test.each([
	["accept", "accepted"],
	["reject", "settings"],
	["ban", "unavailable"],
	["filter", "unavailable"],
	["unknown", "failed"],
])("subscription result %s is interpreted by template, not API success", async (response, status) => {
	host.requestSubscribeMessage.mockResolvedValue({
		[id]: response,
		other: "accept",
		errMsg: "requestSubscribeMessage:ok",
	});
	const result = subscribeOnce(id);
	expect(host.requestSubscribeMessage).toHaveBeenCalledWith({ tmplIds: [id] });
	expect(host.requestSubscribeMessage).toHaveBeenCalledOnce();
	await expect(result).resolves.toBe(status);
});

test("disabled subscriptions recover only with a new tap after returning from settings", async () => {
	host.requestSubscribeMessage.mockRejectedValueOnce(new Error("disabled")).mockResolvedValueOnce({ [id]: "accept" });
	host.getSetting.mockResolvedValue({ subscriptionsSetting: { mainSwitch: false } });
	await expect(subscribeOnce(id)).resolves.toBe("settings");
	expect(host.openSetting).not.toHaveBeenCalled();
	host.openSetting
		.mockResolvedValueOnce({ subscriptionsSetting: { mainSwitch: true, itemSettings: { [id]: "reject" } } })
		.mockResolvedValueOnce({ subscriptionsSetting: { mainSwitch: true, itemSettings: { [id]: "accept" } } });
	await expect(subscriptionSettings(id)).resolves.toBe("settings");
	await expect(subscriptionSettings(id)).resolves.toBe("idle");
	expect(host.openSetting).toHaveBeenCalledWith({ withSubscriptions: true });
	expect(host.requestSubscribeMessage).toHaveBeenCalledOnce();
	await expect(subscribeOnce(id)).resolves.toBe("accepted");
});

test("missing result, a saved accept preference, or host errors cannot imply consent", async () => {
	host.requestSubscribeMessage.mockResolvedValue({ errMsg: "requestSubscribeMessage:ok", other: "accept" });
	host.getSetting.mockResolvedValue({ subscriptionsSetting: { mainSwitch: true, itemSettings: { [id]: "accept" } } });
	await expect(subscribeOnce(id)).resolves.toBe("failed");
	host.openSetting.mockRejectedValue(new Error("unavailable"));
	await expect(subscriptionSettings(id)).resolves.toBe("settings");
});
