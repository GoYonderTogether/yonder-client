// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n, type Locale } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	data: {
		code: "K7M2QX9PAD",
		link: "https://yonder.example/i/K7M2QX9PAD",
		stats: { invitedCount: 3, grantedTotal: 30_000_000 },
		activation: undefined as { limit: number; used: number; remaining: number } | undefined,
		rewardRule: { newUserGets: 10_000_000, inviterGets: 10_000_000, maxInvites: null as number | null },
	},
	save: vi.fn(async () => {}),
	render: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
}));
vi.mock("@yonder/ui-data", () => ({
	useInvite: () => ({ data: state.data }),
	useMe: () => ({ data: { member: { displayName: "Test person" } } }),
}));
vi.mock("./invite-card-image.ts", () => ({
	INVITE_CARD_FILENAME: "yonder-invitation.png",
	saveInviteCard: state.save,
	renderInviteCard: state.render,
}));

import { InviteSection } from "./invite-section.tsx";

function show(locale: Locale = "zh-CN", mode: "mobile" | "wide" = "mobile") {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<ShellProvider value={{ mode, meOpen: true, left: null }}>
				<InviteSection />
			</ShellProvider>
		</I18nextProvider>,
	);
}

function setShare(share?: (data: ShareData) => Promise<void>, canShare?: (data: ShareData) => boolean) {
	Object.defineProperty(navigator, "share", { configurable: true, value: share });
	Object.defineProperty(navigator, "canShare", { configurable: true, value: canShare });
}

beforeEach(() => {
	state.data.activation = undefined;
	state.data.rewardRule.maxInvites = null;
	state.save.mockClear();
	state.render.mockClear();
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: (media: string): MediaQueryList => ({
			matches: true,
			media,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(() => true),
		}),
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	setShare();
});

test("wide layout shows a panorama but exports the same portrait card without stats", async () => {
	const { container } = show("zh-CN", "wide");
	expect(screen.getByRole("heading", { name: "一起使用 Yonder" })).toBeVisible();
	expect(screen.getByRole("img", { name: "扫码加入" })).toBeVisible();
	expect(screen.queryByRole("img", { name: "分享卡片" })).toBeNull();
	await userEvent.click(screen.getByRole("button", { name: "保存图片" }));
	const poster = container.querySelector('svg[viewBox="0 0 600 760"]');
	expect(state.save).toHaveBeenCalledWith(poster);
	expect(poster).toHaveTextContent(state.data.code);
	expect(poster).not.toHaveTextContent("30M");
});

test("the shareable card is visible on entry and excludes private stats", () => {
	show();
	const poster = screen.getByRole("img", { name: "分享卡片" });
	expect(poster).toHaveTextContent("一起使用 Yonder");
	expect(poster).not.toHaveTextContent("30M");
	expect(screen.getByText("30M")).toBeVisible();
	expect(screen.queryByRole("dialog")).toBeNull();
});
test.each([
	["zh-CN", "规则", "好友加入后，在注册包之外可获得 10,000,000 主额度，你可获得 10,000,000 主额度。"],
	[
		"en",
		"Rules",
		"Once they join, they receive 10,000,000 main quota and you receive 10,000,000 main quota, on top of the sign-up package.",
	],
] as const)("shows actual invitation rules in %s", async (locale, rules, reward) => {
	show(locale);
	expect(screen.getByText("Test person")).toBeVisible();
	expect(screen.queryByText(/重置|reset/i)).toBeNull();
	await userEvent.click(screen.getByRole("button", { name: rules }));
	expect(within(screen.getByRole("dialog", { name: rules })).getByText(reward)).toBeVisible();
});

test("copies the link and code directly", async () => {
	const user = userEvent.setup();
	show();
	await user.click(screen.getByRole("button", { name: "复制链接" }));
	await expect(navigator.clipboard.readText()).resolves.toBe(state.data.link);
	await user.click(screen.getByRole("button", { name: "复制邀请码" }));
	await expect(navigator.clipboard.readText()).resolves.toBe(state.data.code);
});
test.each(["立即分享", "微信"])("%s shares the displayed poster", async (label) => {
	const share = vi.fn(async (_: ShareData) => {});
	setShare(share, () => true);
	show();
	await userEvent.click(screen.getByRole("button", { name: label }));
	expect(state.render).toHaveBeenCalledWith(screen.getByRole("img", { name: "分享卡片" }));
	expect(share.mock.calls[0]?.[0].files?.[0]?.name).toBe("yonder-invitation.png");
	expect(share.mock.calls[0]?.[0].text).toContain(state.data.code);
});
test("canceling native sharing is silent", async () => {
	setShare(
		async () => {
			throw new DOMException("cancelled", "AbortError");
		},
		() => true,
	);
	show();
	await userEvent.click(screen.getByRole("button", { name: "立即分享" }));
	expect(screen.queryByRole("alert")).toBeNull();
});
test.each(["立即分享", "保存图片", "微信"])("%s saves the card without native share", async (label) => {
	show();
	await userEvent.click(screen.getByRole("button", { name: label }));
	expect(state.save).toHaveBeenCalledWith(screen.getByRole("img", { name: "分享卡片" }));
});
test("a mobile shell with only the text bridge keeps the PNG fallback", async () => {
	vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockResolvedValue(false) });
	vi.stubGlobal("navigator", { userAgent: "Android" });
	show();
	await userEvent.click(screen.getByRole("button", { name: "立即分享" }));
	expect(state.save).toHaveBeenCalledWith(screen.getByRole("img", { name: "分享卡片" }));
	expect(state.render).not.toHaveBeenCalled();
});

test("does not promise another reward after the server's invitation limit", () => {
	state.data.rewardRule.maxInvites = 3;
	show();
	expect(screen.getByText("邀请奖励已达上限")).toBeVisible();
});

test("an exhausted activation quota disables sharing even with reward capacity", async () => {
	state.data.activation = { limit: 5, used: 5, remaining: 0 };
	show();
	expect(screen.getByText("5 个邀请名额已用完")).toBeVisible();
	for (const name of ["立即分享", "微信", "保存图片", "复制链接", "复制邀请码"]) {
		expect(screen.getByRole("button", { name })).toBeDisabled();
	}
	await userEvent.click(screen.getByRole("button", { name: "规则" }));
	expect(screen.getByText("每个账号最多邀请 5 人，好友首次开通后占用一个名额。")).toBeVisible();
});

test("active beta invitations show people remaining without a larger reward cap", async () => {
	state.data.activation = { limit: 5, used: 4, remaining: 1 };
	state.data.rewardRule.maxInvites = 30;
	show();
	expect(screen.getByText("还可邀请 1 人")).toBeVisible();

	await userEvent.click(screen.getByRole("button", { name: "规则" }));
	expect(screen.queryByText(/最多可获得.*次邀请奖励/)).toBeNull();
});

test("paired preview shares only the personal code and entry instructions without any link or QR", async () => {
	vi.stubEnv("VITE_YONDER_PREVIEW", "1");
	try {
		const share = vi.fn(async (_: ShareData) => {});
		setShare(share);
		show();
		expect(screen.queryByRole("button", { name: "复制链接" })).toBeNull();
		expect(screen.queryByRole("button", { name: "邀请卡" })).toBeNull();
		await userEvent.click(screen.getByRole("button", { name: "立即分享" }));
		const payload = share.mock.calls.at(0)?.[0];
		expect(payload?.url).toBeUndefined();
		expect(payload?.text).toContain(state.data.code);
		expect(payload?.text).toContain("已配对");
		expect(payload?.text).not.toContain("http");
		await userEvent.click(screen.getByRole("button", { name: "规则" }));
		expect(screen.queryByText(state.data.link)).toBeNull();
	} finally {
		vi.unstubAllEnvs();
	}
});
test("preview without a native share sheet can copy just the code or the full instructions", async () => {
	vi.stubEnv("VITE_YONDER_PREVIEW", "1");
	try {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: "复制邀请码" }));
		await expect(navigator.clipboard.readText()).resolves.toBe(state.data.code);
		await user.click(screen.getByRole("button", { name: "复制邀请说明" }));
		const instructions = await navigator.clipboard.readText();
		expect(instructions).toContain("重置为新用户");
		expect(instructions).toContain(state.data.code);
		expect(instructions).not.toContain("http");
	} finally {
		vi.unstubAllEnvs();
	}
});
