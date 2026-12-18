// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { isSettingId, MODEL_SCENES, SETTINGS_CATALOG, type SettingId } from "@yonder/protocol";
import { locate } from "@yonder/ui-shell";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { ME_SECTION_IDS } from "../features/me/views/sections.tsx";
import { SettingAction, settingPath } from "./setting-action.tsx";

const spies = vi.hoisted(() => ({
	preview: vi.fn(),
	refetch: vi.fn(),
	storage: new Map<string, string>(),
	locale: vi.fn(),
	theme: vi.fn(),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({
		storage: {
			get: (key: string) => spies.storage.get(key),
			set: (key: string, v: string) => spies.storage.set(key, v),
			remove: (key: string) => spies.storage.delete(key),
		},
	}),
	useNotificationPreferences: () => ({ data: { version: 3, content: "hidden" }, refetch: spies.refetch }),
	useUpdateNotificationPreferences: () => ({ mutateAsync: spies.preview }),
	useLocalePreference: () => ({ locale: "en", setLocale: spies.locale }),
	useTheme: () => ({ choice: "system", setChoice: spies.theme }),
}));
beforeEach(() => {
	vi.clearAllMocks();
	spies.storage.clear();
});
function show(setting: SettingId, disabled = false) {
	const applied = vi.fn();
	render(
		<MemoryRouter>
			<SettingAction
				setting={setting}
				disabled={disabled}
				skip={<button type="button">skip</button>}
				onApplied={applied}
			/>
		</MemoryRouter>,
	);
	return applied;
}
test("every directory, scene and static panel resolves inside the settings tree", () => {
	for (const id of ME_SECTION_IDS) expect(settingPath(id)).toBe(`/me/${id}`);
	for (const scene of MODEL_SCENES) expect(settingPath(`scene-${scene}`)).toBe(`/me/models/scene-${scene}`);
	for (const [id, target] of Object.entries(SETTINGS_CATALOG)) {
		if (!isSettingId(id)) throw new Error(id);
		const path = settingPath(id, "bot/a");
		if (target.mode === "inline") expect(path).toBeNull();
		else {
			expect(path).toMatch(/^\/me\//);
			expect(path).not.toMatch(/:bot|\.\./);
			expect(ME_SECTION_IDS).toContain(locate(path?.split("?")[0] ?? "")?.detail[0]);
		}
	}
});
test("cards cannot supply a URL, path, credential or prototype property", () => {
	for (const id of [
		"https://example.org",
		"/me/password",
		"../account",
		"__proto__",
		"constructor",
		"toString",
		"account?token=bad",
		null,
		{},
	]) {
		expect(isSettingId(id)).toBe(false);
		expect(settingPath(id as SettingId)).toBeNull();
	}
	expect(settingPath("bot-profile", "..")).toBe("/me/bots");
	expect(settingPath("channel-qq", "a/b?x=3")).toBe("/me/channels/qq?bot=a%2Fb%3Fx%3D3");
});
test("notification preview waits for persistence and refetches after conflict", async () => {
	const applied = show("notification-preview");
	spies.preview.mockRejectedValueOnce(new Error("conflict"));
	fireEvent.click(screen.getByText("notifications.preview.full"));
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await screen.findByRole("alert");
	expect(spies.refetch).toHaveBeenCalledOnce();
	expect(applied).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("notifications.preview.inside"));
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.preview).toHaveBeenLastCalledWith({ content: "hidden", configured: false, version: 3 });
});
test("a legacy Bot mute card can be dismissed but cannot change settings", () => {
	const applied = show("notification-mute");
	expect(screen.getByRole("button", { name: "skip" })).toBeInTheDocument();
	expect(screen.queryByRole("switch")).not.toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test("sound is local to this device", () => {
	const applied = show("notification-sound");
	fireEvent.click(screen.getByRole("switch"));
	expect(spies.storage.get("notification-sound")).toBe("off");
	expect(applied).toHaveBeenCalledOnce();
});
test("desktop close never claims success on the web", () => {
	const applied = show("desktop-close");
	expect(screen.getByText("questionCards.needsDesktop")).toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test("an older style card stays readable and skippable without applying anything", () => {
	const applied = show("style");
	expect(screen.getByText("questionCards.styleRetired")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "skip" })).toBeInTheDocument();
	expect(screen.queryByText("questionCards.applySettings")).not.toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test.each([
	["theme", "common.theme.dark", "dark"],
	["language", "common.locale.zhCN", "zh-CN"],
] as const)("apply %s only after local confirmation", async (setting, key, value) => {
	const applied = show(setting);
	fireEvent.click(screen.getByText(key));
	expect(applied).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(setting === "theme" ? spies.theme : spies.locale).toHaveBeenCalledWith(value);
});

test("panel settings downgrade to inline link pills instead of empty shell cards", () => {
	const applied = show("devices");
	const button = screen.getByRole("button", { name: "questionCards.openSettings" });
	expect(button.closest("[data-setting-inline-link]")).not.toBeNull();
	fireEvent.click(button);
	expect(applied).toHaveBeenCalledOnce();
});
