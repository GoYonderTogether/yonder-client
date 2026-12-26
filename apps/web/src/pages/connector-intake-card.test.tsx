// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorWatchItem } from "@yonder/protocol";
import { createMemoryStorage, DataProvider } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { ConnectorIntakeMessageCard } from "./connector-intake-card.tsx";

const intake = {
	connectorId: "apple-photos",
	name: "Photos",
	deviceId: "dev-1",
	deviceName: "Studio Mac",
	window: { pastDays: 30, futureDays: 0 },
};
const paused: ConnectorWatchItem = {
	...intake,
	sessionId: "photos",
	status: "paused",
	online: true,
	lastCheckCount: 431,
	lastCheckedAt: "2026-12-20T00:00:00Z",
	lastCheckOutcome: "enqueued",
};

afterEach(() => {
	vi.unstubAllGlobals();
});

function show(connectors: ConnectorWatchItem[], sessions: string[]) {
	const reads: string[] = [];
	const open = vi.fn();
	vi.stubGlobal("fetch", async (url: string) => {
		const path = new URL(url).pathname;
		if (path === "/v1/auth/refresh") return Response.json({ accessToken: "test" });
		if (path === "/v1/me") return Response.json({ member: { id: "self" }, bot: { id: "bot" } });
		reads.push(path);
		if (path === "/v1/devices") return Response.json({ items: [] });
		return Response.json({ connectors, goals: [], schedules: [] });
	});
	render(
		<DataProvider baseUrl="http://intake.test" appVersion="test" clientKind="web" storage={createMemoryStorage()}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				{sessions.map((id) => (
					<ConnectorIntakeMessageCard key={id} intake={intake} sessionId={id} onOpen={open} />
				))}
			</I18nextProvider>
		</DataProvider>,
	);
	return { reads, open };
}

test("multiple cards share one watch read and retain their own session, device and initial range", async () => {
	const { reads, open } = show(
		[{ ...paused, sessionId: "other", online: false }, paused],
		["photos", "other", "missing"],
	);
	const card = await screen.findByRole("button", { name: /Apple 相册.*Studio Mac · 近 30 天\s*已暂停$/ });
	expect(card.querySelector(".interaction-card-marker")).toHaveTextContent("已暂停");
	expect(card.querySelector(".interaction-card-status")).toBeNull();
	fireEvent.click(card);
	expect(open).toHaveBeenCalledWith("photos");
	expect(screen.getAllByText("已暂停")).toHaveLength(2);
	expect(screen.getByRole("button", { name: /Studio Mac · 近 30 天.*设备离线.*已暂停/ })).toBeVisible();
	expect(screen.getAllByText("Apple 相册")).toHaveLength(3);
	expect(screen.queryByText(/正在导入|431/)).toBeNull();
	expect(reads.sort()).toEqual(["/v1/devices", "/v1/watches"]);
});

test("ambiguous devices and mismatched sources cannot supply progress to a card", async () => {
	show(
		[
			paused,
			{ ...paused, deviceId: "dev-2" },
			{ ...paused, sessionId: "different", connectorId: "apple-notes" },
			{ ...paused, sessionId: "control", status: "idle" },
		],
		["photos", "different", "control"],
	);
	await screen.findByText(/首次整理尚未完成/);
	expect(screen.getAllByText("Apple 相册")).toHaveLength(3);
	expect(screen.queryByText(/已暂停|正在导入/)).toBeNull();
});

test("the latest check on the same device reports discovery without claiming import", async () => {
	show(
		[
			paused,
			{ ...paused, lastCheckedAt: "2026-12-21T00:00:00Z", online: false },
			{ ...paused, lastCheckedAt: "2026-12-21T00:00:00Z", status: "syncing" },
		],
		["photos"],
	);
	await screen.findByText("发现新内容");
	expect(screen.getByText(/最近检查/)).toBeVisible();
	expect(screen.queryByText(/设备离线|已暂停|正在导入|431/)).toBeNull();
});

test("a scheduled check with no observed changes never claims new content or a live device", async () => {
	show([{ ...paused, lastCheckCount: 0, status: "syncing" }], ["photos"]);
	await screen.findByText(/最近检查/);
	expect(screen.queryByText(/发现新内容|设备在线|正在导入|没有新变化/)).toBeNull();
});
