// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { MeetingDevices } from "./meeting-sources.tsx";

const devices = vi.hoisted(() => vi.fn());
vi.mock("@yonder/ui-data", () => ({ useDevices: devices }));

test("account connections are distinct from capture roles and unavailable presence never means offline", () => {
	const i18n = createI18n("zh-CN");
	const items = [
		{ id: "one", name: "Phone", status: "offline" },
		{ id: "two", name: "Phone", status: "online" },
	];
	devices.mockReturnValue({ isFetchedAfterMount: true, data: { items, snapshotUnavailable: true } });
	const view = (offline = false) => (
		<I18nextProvider i18n={i18n}>
			<MeetingDevices sources={[]} localAudioRole="backup_audio" offline={offline} />
		</I18nextProvider>
	);
	const panel = render(view());
	expect(devices).not.toHaveBeenCalled();
	const trigger = panel.getByRole("button");
	fireEvent.click(trigger);
	expect(panel.getByText("备份，不转写")).toBeTruthy();
	expect(panel.getAllByText("状态未知")).toHaveLength(2);
	expect(panel.queryByText("离线")).toBeNull();
	devices.mockReturnValue({ isFetchedAfterMount: true, data: { items } });
	panel.rerender(view());
	expect(panel.getByText("在线")).toBeTruthy();
	expect(panel.getByText("离线")).toBeTruthy();
	panel.rerender(view(true));
	expect(panel.getAllByText("状态未知")).toHaveLength(2);
	fireEvent.keyDown(trigger, { key: "Escape" });
	expect(panel.queryByRole("group")).toBeNull();
});
