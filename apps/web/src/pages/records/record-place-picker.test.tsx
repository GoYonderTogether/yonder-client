// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type RecordMapRequest, wgs84ToGcj02 } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mapProjection } from "./record-map-projection.ts";
import { RecordPlacePicker } from "./record-place-picker.tsx";

const mac = vi.hoisted(() => ({ shell: vi.fn(), invoke: vi.fn() }));
vi.mock("../../lib/platform.ts", async (original) => ({
	...(await original<typeof import("../../lib/platform.ts")>()),
	isMacDesktopShell: mac.shell,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mac.invoke }));
const api = vi.hoisted(() => ({ recordMap: vi.fn(), searchRecordPlaces: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({ useApi: () => api }));
const i18n = createI18n("zh-CN");
const gps = { lat: 30.25, lng: 120.15 };
const change = vi.fn(),
	close = vi.fn(),
	locate = vi.fn();
function mount(place = "", location?: typeof gps) {
	return render(
		<I18nextProvider i18n={i18n}>
			<RecordPlacePicker place={place} location={location} onChange={change} onClose={close} />
		</I18nextProvider>,
	);
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
beforeEach(() => {
	vi.stubEnv("VITE_YONDER_LOCAL_ATLAS", "0");
	vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition: locate } });
	api.recordMap.mockImplementation(async (req: RecordMapRequest) => ({
		...req,
		centerGcj02: wgs84ToGcj02(req.center),
		image: "data:image/png;base64,AAAA",
	}));
});
afterEach(async () => {
	cleanup();
	await waitFor(() => expect(history.state?.attachmentPreview).toBeUndefined());
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.resetAllMocks();
});

test("without a basemap, a blank click cannot pin a default point and a name alone is allowed", () => {
	mount();
	fireEvent.click(document.querySelector(".record-map-hit") as Element);
	expect(screen.getByRole("button", { name: "完成" })).toBeDisabled();
	click("自定义地点");
	fireEvent.change(screen.getByLabelText("给地点起个名字"), { target: { value: " 自己的花园 " } });
	click("完成");
	expect(change).toHaveBeenCalledWith("自己的花园", undefined);
	expect(locate).not.toHaveBeenCalled();
	expect(api.recordMap).not.toHaveBeenCalled();
	expect(api.searchRecordPlaces).not.toHaveBeenCalled();
});
test("cancel after clearing returns to the unchanged draft", async () => {
	mount("花园", gps);
	click("清除位置");
	expect(screen.queryByText("花园")).toBeNull();
	history.back();
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(change).not.toHaveBeenCalled();
});
test("clearing is committed only on Done, and a slow fix does not restore a removed point", () => {
	mount("花园", gps);
	click("使用当前位置");
	expect(locate).toHaveBeenCalledOnce();
	click("清除位置");
	locate.mock.calls[0]?.[0]({ coords: { latitude: 10, longitude: 12 } });
	click("完成");
	expect(change).toHaveBeenCalledWith("", undefined);
	expect(api.recordMap).not.toHaveBeenCalled();
});
test("search transmits only a confirmed keyword. Picking a hit requests only the new map center", async () => {
	api.searchRecordPlaces.mockResolvedValue({ places: [{ name: "西湖", address: "杭州", location: gps }] });
	mount("秘密地点", { lat: 31, lng: 120 });
	fireEvent.change(screen.getByLabelText("搜索地点"), { target: { value: "西湖" } });
	expect(api.searchRecordPlaces).not.toHaveBeenCalled();
	click("搜索");
	const result = await screen.findByRole("button", { name: /西湖.*杭州/ });
	expect(api.searchRecordPlaces).toHaveBeenCalledWith({ keyword: "西湖" }, expect.any(AbortSignal));
	expect(api.recordMap).not.toHaveBeenCalled();
	fireEvent.click(result);
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledOnce());
	expect(api.recordMap).toHaveBeenCalledWith(
		{ center: gps, zoom: 16, width: 380, height: 300 },
		expect.any(AbortSignal),
	);
	expect(change).not.toHaveBeenCalled();
	click("完成");
	expect(change).toHaveBeenCalledWith("西湖", gps);
});
test("online map can be dragged, tapped and zoomed. Unmounting it cancels pending requests", async () => {
	const { unmount } = mount("地点", gps);
	expect(api.recordMap).not.toHaveBeenCalled();
	await waitFor(() => expect(document.querySelector(".record-map-image")).toBeTruthy());
	const hit = document.querySelector(".record-map-hit") as Element;
	const last = gps.lng.toFixed(5);
	fireEvent.pointerDown(hit, { pointerId: 1, clientX: 190, clientY: 150, button: 0 });
	fireEvent.pointerUp(hit, { pointerId: 1, clientX: 210, clientY: 150, button: 0 });
	expect(screen.queryByText(new RegExp(last))).toBeNull();
	fireEvent.pointerDown(hit, { pointerId: 1, clientX: 230, clientY: 150, button: 0 });
	fireEvent.pointerUp(hit, { pointerId: 1, clientX: 230, clientY: 150, button: 0 });
	click("放大");
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledTimes(2));
	const [request, signal] = api.recordMap.mock.calls[1] ?? [];
	expect(request.zoom).toBe(17);
	expect(request.center.lng).toBeGreaterThan(gps.lng);
	click("完成");
	unmount();
	expect(signal.aborted).toBe(true);
	expect(change).toHaveBeenCalledWith("", request.center);
});
test("Map unavailable leaves an existing fix intact and accepts an edited name", async () => {
	api.recordMap.mockRejectedValueOnce(new Error("503"));
	mount("地点", gps);
	await screen.findByText(/地图不可用/);
	click("自定义地点");
	fireEvent.change(screen.getByLabelText("给地点起个名字"), { target: { value: "江边" } });
	click("完成");
	expect(change).toHaveBeenCalledWith("江边", gps);
});

test.each([false, true])("pixel offsets round-trip to the same WGS84 fixes, online=%s", (online) => {
	const view = mapProjection({ center: gps, zoom: 16 }, 380, 300, online);
	const point = view.offset(102, -64);
	expect(point.lat).toBeGreaterThan(gps.lat);
	const pos = view.locate(point.lng, point.lat);
	expect(pos.x).toBeCloseTo(292, 4);
	expect(pos.y).toBeCloseTo(86, 4);
	expect(view.locate(gps.lng, gps.lat)).toEqual({ x: 190, y: 150 });
});

const near = { name: "河畔公园", address: "湖滨路", location: { lat: gps.lat + 0.0003, lng: gps.lng } };
function requestLocation() {
	locate.mockImplementationOnce((ok) => ok({ coords: { latitude: gps.lat, longitude: gps.lng } }));
	click("使用当前位置");
}
test("a nearby suggestion labels the actual dropped point. Zoom preserves the point and does not requery places", async () => {
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount();
	requestLocation();
	const item = await screen.findByRole("button", { name: /河畔公园/ });
	expect(item).toHaveAttribute("aria-pressed", "true");
	expect(item).toHaveTextContent("33 m · 湖滨路");
	expect(api.searchRecordPlaces).toHaveBeenCalledWith({ keyword: "", center: gps }, expect.any(AbortSignal));
	click("放大");
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledTimes(2));
	expect(api.searchRecordPlaces).toHaveBeenCalledOnce();
	click("完成");
	expect(change).toHaveBeenCalledWith(near.name, gps);
});
test("selecting a nearby row moves the map and keeps its list, with the original pin still available", async () => {
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount();
	requestLocation();
	fireEvent.click(await screen.findByRole("button", { name: /河畔公园/ }));
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledTimes(2));
	expect(api.recordMap.mock.calls[1]?.[0]?.center).toEqual(near.location);
	expect(api.searchRecordPlaces).toHaveBeenCalledOnce();
	expect(screen.getByRole("button", { name: "地图选点" })).toBeEnabled();
	click("完成");
	expect(change).toHaveBeenCalledWith(near.name, near.location);
});
test("search cancellation does not share the previous private pin or discard the current selection", async () => {
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount("旧地点", gps);
	click("展开地点列表");
	expect(screen.getByRole("button", { name: "收起地点列表" })).toHaveAttribute("aria-expanded", "true");
	fireEvent.change(screen.getByLabelText("搜索地点"), { target: { value: "公园" } });
	click("搜索");
	await screen.findByRole("button", { name: /湖滨路/ });
	expect(api.searchRecordPlaces).toHaveBeenCalledWith({ keyword: "公园" }, expect.any(AbortSignal));
	history.back();
	await waitFor(() => expect(screen.getByRole("button", { name: "完成" })).toBeEnabled());
	expect(screen.queryByText(/高德/)).toBeNull();
	expect(close).not.toHaveBeenCalled();
	expect(change).not.toHaveBeenCalled();
	click("完成");
	expect(change).toHaveBeenCalledWith("旧地点", gps);
});
test("starting a new search cancels pending nearby results; choosing a hit leaves search history", async () => {
	api.searchRecordPlaces.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue({ places: [near] });
	mount();
	requestLocation();
	await waitFor(() => expect(api.searchRecordPlaces).toHaveBeenCalledOnce());
	const marker = history.state.attachmentPreview;
	fireEvent.change(screen.getByLabelText("搜索地点"), { target: { value: "公园" } });
	expect(api.searchRecordPlaces.mock.calls[0]?.[1]?.aborted).toBe(true);
	click("搜索");
	fireEvent.click(await screen.findByRole("button", { name: /湖滨路/ }));
	await waitFor(() => expect(history.state.attachmentPreview).toBe(marker));
	expect(api.searchRecordPlaces).toHaveBeenLastCalledWith({ keyword: "公园", center: gps }, expect.any(AbortSignal));
	expect(screen.getByRole("button", { name: /湖滨路/ })).toHaveAttribute("aria-pressed", "true");
	click("完成");
	expect(change).toHaveBeenCalledWith(near.name, near.location);
});

test("opening directly displays the map and nearby places with existing permission", async () => {
	vi.stubGlobal("navigator", { ...navigator, permissions: { query: async () => ({ state: "granted" }) } });
	locate.mockImplementationOnce((ok) => ok({ coords: { latitude: gps.lat, longitude: gps.lng } }));
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount();
	await screen.findByRole("button", { name: /河畔公园/ });
	expect(screen.queryByText(/高德|本次开启/)).toBeNull();
	expect(api.recordMap).toHaveBeenCalledWith(expect.objectContaining({ center: gps }), expect.any(AbortSignal));
	expect(change).not.toHaveBeenCalled();
});
test.each(["prompt", "denied"])("map opens without requesting device location when permission is %s", async (state) => {
	vi.stubGlobal("navigator", { ...navigator, permissions: { query: async () => ({ state }) } });
	mount();
	await waitFor(() => expect(api.recordMap).toHaveBeenCalledOnce());
	expect(locate).not.toHaveBeenCalled();
	expect(screen.getByRole("button", { name: "完成" })).toBeDisabled();
});

test("a late permission check cannot overwrite custom input", async () => {
	const permission = Promise.resolve({ state: "granted" });
	vi.stubGlobal("navigator", { ...navigator, permissions: { query: () => permission } });
	mount();
	click("自定义地点");
	fireEvent.change(screen.getByLabelText("给地点起个名字"), { target: { value: "小书店" } });
	await permission;
	expect(locate).not.toHaveBeenCalled();
	click("完成");
	expect(change).toHaveBeenCalledWith("小书店", undefined);
});

const prepare = "plugin:yonder-notifications|prepare_location";
const read = "plugin:yonder-notifications|current_location";
test("Mac opens silently, then requests permission and one native fix on click", async () => {
	mac.shell.mockReturnValue(true);
	mac.invoke
		.mockRejectedValueOnce("location_permission_required")
		.mockResolvedValueOnce(undefined)
		.mockResolvedValueOnce({ latitude: gps.lat, longitude: gps.lng });
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount();
	await waitFor(() => expect(mac.invoke).toHaveBeenCalledWith(read));
	await waitFor(() => expect(screen.getByRole("button", { name: "使用当前位置" })).toBeEnabled());
	expect(screen.queryByRole("alert")).toBeNull();
	click("使用当前位置");
	await screen.findByRole("button", { name: /河畔公园/ });
	expect(mac.invoke.mock.calls).toEqual([[read], [prepare], [read]]);
	expect(locate).not.toHaveBeenCalled();
	click("完成");
	expect(change).toHaveBeenCalledWith(near.name, gps);
});

test.each([
	["location_services_disabled", "开启定位服务"],
	["location_permission_required", "允许 Yonder 使用位置"],
	["location_timeout", "定位超时"],
])("Mac explains %s and retains the draft", async (reason, message) => {
	mac.shell.mockReturnValue(true);
	if (reason === "location_timeout") mac.invoke.mockResolvedValueOnce(undefined);
	mac.invoke.mockRejectedValueOnce(reason);
	mount("花园");
	click("使用当前位置");
	expect(await screen.findByRole("alert")).toHaveTextContent(message);
	expect(mac.invoke.mock.calls).toEqual(reason === "location_timeout" ? [[prepare], [read]] : [[prepare]]);
	expect(locate).not.toHaveBeenCalled();
});

test("Mac stops after permission if the picker closed", async () => {
	mac.shell.mockReturnValue(true);
	let grant!: () => void;
	const permission = new Promise<void>((resolve) => {
		grant = resolve;
	});
	mac.invoke.mockReturnValueOnce(permission);
	const { unmount } = mount("花园");
	click("使用当前位置");
	await waitFor(() => expect(mac.invoke).toHaveBeenCalledWith(prepare));
	unmount();
	grant();
	await permission;
	expect(mac.invoke.mock.calls).toEqual([[prepare]]);
});

test("Mac reuses existing access without prompting on open", async () => {
	mac.shell.mockReturnValue(true);
	mac.invoke.mockResolvedValueOnce({ latitude: gps.lat, longitude: gps.lng });
	api.searchRecordPlaces.mockResolvedValue({ places: [near] });
	mount();
	await screen.findByRole("button", { name: /河畔公园/ });
	expect(mac.invoke.mock.calls).toEqual([[read]]);
	expect(locate).not.toHaveBeenCalled();
	expect(change).not.toHaveBeenCalled();
});
