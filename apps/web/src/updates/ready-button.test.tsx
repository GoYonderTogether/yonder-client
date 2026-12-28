// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { ICON_STROKE } from "@yonder/ui-tokens";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import * as clipboard from "../lib/clipboard.ts";
import { beginDeviceWork } from "../lib/device-work.ts";
import type { DeviceUpdateGuard } from "./device-update-runtime.ts";
import * as drivers from "./drivers.ts";
import { UpdateProvider } from "./provider.tsx";
import { UpdateReadyButton, UpdateReadyButtonView } from "./ready-button.tsx";
import * as state from "./state.ts";
import { createUpdater, type UpdateDriver, UpdateInstallError } from "./state.ts";
import { UpdateTopNotice } from "./top-notice.tsx";

afterEach(() => vi.restoreAllMocks());

function renderDesktop(check: UpdateDriver["check"], guard: Partial<DeviceUpdateGuard> = {}) {
	const updater = createUpdater({ platform: "desktop", check });
	vi.spyOn(drivers, "updatePlatform").mockReturnValue("desktop");
	vi.spyOn(state, "createUpdater").mockReturnValue(updater);
	const view = (owner: string) => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<UpdateProvider owner={owner}>
				<UpdateReadyButton />
				<UpdateTopNotice
					recording={false}
					shortVoice={false}
					busy={() => false}
					persist={async () => true}
					{...guard}
				/>
			</UpdateProvider>
		</I18nextProvider>
	);
	const { rerender } = render(view("first"));
	return {
		check: () => act(() => updater.check()),
		switchOwner: () => rerender(view("second")),
		refresh: () => rerender(view("first")),
	};
}

const ready = () => screen.getByRole("button", { name: /版本 0.3.12 已下载/ });
const fixture =
	(install = vi.fn()) =>
	async () => ({ version: "0.3.12", required: false, download: async () => {}, install });
const recording = { recording: true, recordingInfo: { id: "1", title: "产品周会", paused: false } };

test("idle desktop updates immediately and retries in place", async () => {
	const install = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValue(undefined);
	const persist = vi.fn(async () => true);
	const { check } = renderDesktop(fixture(install), { persist });
	await check();
	const button = ready();
	expect(button).toHaveClass("size-11", "rounded-full");
	expect(button.firstElementChild).toHaveClass("size-[var(--control-sm)]", "rounded-full", "bg-[var(--color-accent)]");
	expect(button.querySelector("svg")).toHaveAttribute("width", "20");
	expect(button.querySelector("svg")).toHaveAttribute("stroke-width", String(ICON_STROKE.normal));
	fireEvent.click(button);
	expect(screen.queryByRole("dialog")).toBeNull();
	fireEvent.click(await screen.findByRole("button", { name: "安装更新失败 · 重试" }));
	await waitFor(() => expect(install).toHaveBeenCalledTimes(2));
	expect(persist).toHaveBeenCalledTimes(2);
});

test("live recording needs consent for the current recording only", async () => {
	const install = vi.fn();
	const guard = { ...recording };
	const { check, refresh } = renderDesktop(fixture(install), guard);
	await check();
	fireEvent.click(ready());
	expect(screen.getByRole("dialog")).toHaveTextContent("先保存「产品周会」，重启后尝试续录");
	fireEvent.click(screen.getByRole("button", { name: "取消" }));
	expect(install).not.toHaveBeenCalled();
	fireEvent.click(ready());
	guard.recordingInfo = { ...guard.recordingInfo, id: "2", title: "设计评审" };
	refresh();
	fireEvent.click(screen.getByRole("button", { name: "重启并安装" }));
	expect(screen.getByRole("dialog")).toHaveTextContent("设计评审");
	expect(install).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "重启并安装" }));
	await waitFor(() => expect(install).toHaveBeenCalledOnce());
});

test("paused recording does not trigger confirmation", async () => {
	const install = vi.fn();
	const { check } = renderDesktop(fixture(install), {
		...recording,
		recordingInfo: { ...recording.recordingInfo, paused: true },
	});
	await check();
	fireEvent.click(ready());
	await waitFor(() => expect(install).toHaveBeenCalledOnce());
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("waiting can be cancelled and does not imply consent to interrupt recording", async () => {
	let blocked = true;
	const install = vi.fn();
	const { check } = renderDesktop(fixture(install), { ...recording, busy: () => blocked });
	await check();
	vi.useFakeTimers();
	try {
		fireEvent.click(ready());
		fireEvent.click(screen.getByRole("button", { name: /当前操作完成后更新 · 取消/ }));
		blocked = false;
		await act(() => vi.advanceTimersByTimeAsync(1200));
		expect(screen.queryByRole("dialog")).toBeNull();
		blocked = true;
		fireEvent.click(ready());
		blocked = false;
		await act(() => vi.advanceTimersByTimeAsync(1200));
		expect(screen.getByRole("dialog")).toHaveTextContent("产品周会");
		expect(install).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("named background work waits and updates automatically when finished", async () => {
	const install = vi.fn();
	const context = { ownerId: "first", deviceId: "device", sessionId: "session" };
	const end = beginDeviceWork({ context, id: "work", botName: "小鱼", title: "整理会议纪要" });
	const { check } = renderDesktop(fixture(install), { context });
	await check();
	vi.useFakeTimers();
	try {
		fireEvent.click(ready());
		expect(screen.getByRole("button", { name: /小鱼的任务「整理会议纪要」/ })).toBeEnabled();
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(install).not.toHaveBeenCalled();
		end();
		await act(() => vi.advanceTimersByTimeAsync(1100));
		expect(install).toHaveBeenCalledOnce();
	} finally {
		end();
		vi.useRealTimers();
	}
});

test("failed save without a stable draft stays retryable without offering to discard it", async () => {
	const install = vi.fn();
	const persist = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
	const { check } = renderDesktop(fixture(install), { persist });
	await check();
	fireEvent.click(ready());
	fireEvent.click(await screen.findByRole("button", { name: "草稿保存失败 · 重试" }));
	await waitFor(() => expect(install).toHaveBeenCalledOnce());
});

test.each(["owner", "version", "draft"])("restart expires if %s changes during draft save", async (change) => {
	let finish!: () => void;
	const persist = vi.fn(
		() =>
			new Promise<boolean>((resolve) => {
				finish = () => resolve(true);
			}),
	);
	const install = vi.fn();
	let version = "0.3.12";
	const guard = { persist, draft: {} };
	const { check, switchOwner, refresh } = renderDesktop(
		async () => ({ version, required: false, download: async () => {}, install }),
		guard,
	);
	await check();
	const button = ready();
	fireEvent.click(button);
	fireEvent.click(button);
	await waitFor(() => expect(persist).toHaveBeenCalledOnce());
	if (change === "owner") switchOwner();
	else if (change === "version") {
		version = "0.3.13";
		await check();
	} else {
		guard.draft = {};
		refresh();
	}
	await act(async () => finish());
	expect(install).not.toHaveBeenCalled();
});

test.each([
	["offer", "无法确认更新版本"],
	["recording", "无法保存录音"],
	["restart", "已安装，重启失败"],
] as const)("shows %s failure in place", async (issue, title) => {
	const { check } = renderDesktop(fixture(vi.fn().mockRejectedValue(new UpdateInstallError(issue))));
	await check();
	fireEvent.click(ready());
	expect(await screen.findByRole("button", { name: `${title} · 重试` })).toBeEnabled();
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("Android has no desktop restart shortcut", async () => {
	const updater = createUpdater({
		platform: "android",
		check: async () => ({ version: "0.3.12", required: false, download: async () => {} }),
	});
	await updater.check();
	const view = render(
		<I18nextProvider i18n={createI18n("en")}>
			<UpdateReadyButtonView updater={updater} />
		</I18nextProvider>,
	);
	expect(view.container).toBeEmptyDOMElement();
});

test("download progress is non-interactive, honest about unknown size, and turns ready only on completion", async () => {
	let report!: (downloaded: number, total: number) => void;
	let complete!: () => void;
	const install = vi.fn();
	const updater = createUpdater({
		platform: "desktop",
		check: async () => ({
			version: "0.3.12",
			required: false,
			install,
			download: (progress) => {
				report = progress;
				return new Promise<void>((resolve) => {
					complete = resolve;
				});
			},
		}),
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<UpdateReadyButtonView updater={updater} />
		</I18nextProvider>,
	);
	let checking!: Promise<void>;
	await act(async () => {
		checking = updater.check();
	});
	const progress = screen.getByRole("progressbar");
	expect(progress).not.toHaveAttribute("aria-valuenow");
	expect(progress).not.toHaveTextContent("%");
	expect(screen.queryByRole("button")).toBeNull();
	act(() => report(37, 100));
	expect(progress).toHaveAttribute("aria-valuenow", "37");
	expect(progress).toHaveTextContent("37%");
	expect(progress.querySelector('[pathLength="100"]')).toHaveAttribute("stroke-dasharray", "37 100");
	act(() => report(100, 100));
	expect(screen.queryByRole("button")).toBeNull();
	await act(async () => {
		complete();
		await checking;
	});
	expect(screen.queryByRole("progressbar")).toBeNull();
	expect(screen.getByRole("button", { name: /版本 0.3.12 已下载/ })).toBeEnabled();
	expect(install).not.toHaveBeenCalled();
});

test("failed downloads stay visible without exposing an install action", async () => {
	const updater = createUpdater({
		platform: "desktop",
		check: async () => ({
			version: "0.3.12",
			required: false,
			download: async () => {
				throw new Error("offline");
			},
		}),
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<UpdateReadyButtonView updater={updater} />
		</I18nextProvider>,
	);
	await act(() => updater.check());
	expect(screen.getByRole("status")).toHaveTextContent("下载失败");
	expect(screen.queryByRole("button")).toBeNull();
});

test("failed save offers an explicit one-time update and manual text copy", async () => {
	const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(true);
	const install = vi.fn().mockRejectedValueOnce(new UpdateInstallError("offer"));
	const persist = vi.fn().mockResolvedValue(false);
	const { check } = renderDesktop(fixture(install), {
		persist,
		draftText: "待发送",
		draft: {},
		canDiscardDraft: () => true,
	});
	await check();
	fireEvent.click(ready());
	expect(await screen.findByRole("dialog")).toHaveTextContent("未保存的草稿和附件可能丢失");
	expect(copy).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "复制草稿文字" }));
	expect(await screen.findByText("已复制")).toBeInTheDocument();
	expect(copy).toHaveBeenCalledWith("待发送", { fallback: true });
	fireEvent.click(screen.getByRole("button", { name: "取消" }));
	expect(install).not.toHaveBeenCalled();
	fireEvent.click(ready());
	fireEvent.click(await screen.findByRole("button", { name: "仍然更新" }));
	fireEvent.click(await screen.findByRole("button", { name: "无法确认更新版本 · 重试" }));
	expect(await screen.findByRole("dialog")).toBeInTheDocument();
	expect(install).toHaveBeenCalledOnce();
	expect(persist).toHaveBeenCalledTimes(3);
});

test.each(["owner", "version", "draft", "busy", "recording", "generation"])(
	"force consent expires on changed %s",
	async (change) => {
		let stable = true,
			blocked = false,
			version = "0.3.12";
		const install = vi.fn();
		const guard = {
			persist: async () => false,
			draft: {},
			canDiscardDraft: () => stable,
			busy: () => blocked,
			recording: false,
			recordingInfo: recording.recordingInfo,
		};
		const { check, refresh, switchOwner } = renderDesktop(
			async () => ({ version, required: false, download: async () => {}, install }),
			guard,
		);
		await check();
		fireEvent.click(ready());
		await screen.findByRole("dialog");
		expect(screen.queryByText("复制草稿文字")).toBeNull();
		if (change === "owner") switchOwner();
		if (change === "version") {
			version = "0.3.13";
			await check();
		}
		if (change === "draft") {
			guard.draft = {};
			refresh();
		}
		if (change === "busy") blocked = true;
		if (change === "recording") {
			guard.recording = true;
			refresh();
		}
		if (change === "generation") stable = false;
		const force = screen.queryByRole("button", { name: "仍然更新" });
		if (force) fireEvent.click(force);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(install).not.toHaveBeenCalled();
	},
);
