// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { PERSON_PRESETS, personPreset } from "@yonder/ui-components";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProfileEditor } from "./profile-editor.tsx";

const state = vi.hoisted(() => ({
	person: { id: "owner", handle: "test", displayName: "用户01234", avatarUrl: null as string | null },
	birthday: null as string | null | undefined,
	update: vi.fn(),
	upload: vi.fn(),
	dirty: vi.fn(),
}));

vi.mock("@yonder/ui-data", () => ({
	useMe: () => ({ data: { member: state.person, birthday: state.birthday } }),
	useUpdateMe: () => ({ mutateAsync: state.update }),
	useUploadAvatar: () => ({ mutateAsync: state.upload }),
	AvatarImageTooLargeError: class extends Error {},
}));

beforeEach(() => {
	vi.resetAllMocks();
	state.birthday = null;
	state.person.displayName = "用户01234";
	state.person.avatarUrl = null;
	state.update.mockImplementation(async (patch) => {
		if ("birthday" in patch) state.birthday = patch.birthday;
		if ("displayName" in patch) state.person.displayName = patch.displayName;
		return { birthday: state.birthday };
	});
	Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:local") });
	Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(URL, "createObjectURL");
	Reflect.deleteProperty(URL, "revokeObjectURL");
});

function open(locale: "zh-CN" | "en" = "zh-CN") {
	render(
		<I18nextProvider i18n={createI18n(locale)}>
			<ProfileEditor onDirtyChange={state.dirty} />
		</I18nextProvider>,
	);
	return userEvent.setup();
}
const photo = new File(["file"], "me.jpg", { type: "image/jpeg" });
const pickPhoto = () => fireEvent.change(screen.getByLabelText("头像"), { target: { files: [photo] } });
const button = (name: string) => screen.getByRole("button", { name });

test("changing the month never silently substitutes a date, and leap day needs no year", async () => {
	const user = open();
	await user.click(button("生日"));
	await user.selectOptions(screen.getByLabelText("月"), "01");
	await user.selectOptions(screen.getByLabelText("日"), "31");
	await user.selectOptions(screen.getByLabelText("月"), "02");
	expect(screen.getByLabelText("日")).toHaveValue("");
	await user.click(button("保存"));
	expect(screen.getByRole("alert")).toHaveTextContent("月和日");
	expect(state.update).not.toHaveBeenCalled();
	await user.selectOptions(screen.getByLabelText("日"), "29");
	await user.click(button("保存"));
	expect(state.update).toHaveBeenCalledWith({ birthday: "02-29" });
});

test("failed profile update preserves drafts, failed upload retries only the photo", async () => {
	const user = open();
	state.update.mockRejectedValueOnce(new Error("offline"));
	state.upload.mockRejectedValueOnce(new Error("offline"));
	pickPhoto();
	await user.clear(screen.getByLabelText("昵称"));
	await user.type(screen.getByLabelText("昵称"), "小河");
	await user.click(button("生日"));
	await user.selectOptions(screen.getByLabelText("月"), "03");
	await user.selectOptions(screen.getByLabelText("日"), "05");
	const save = button("保存");
	await user.click(save);
	expect(state.upload).not.toHaveBeenCalled();
	expect(screen.getByLabelText("昵称")).toHaveValue("小河");
	await user.click(save);
	expect(state.update).toHaveBeenLastCalledWith({ displayName: "小河", birthday: "03-05" });
	expect(screen.getByRole("alert")).toHaveTextContent("其他资料已保存");
	expect(screen.queryByRole("status")).toBeNull();
	await user.click(save);
	expect(state.upload).toHaveBeenCalledWith(photo);
	expect(state.upload).toHaveBeenCalledTimes(2);
	expect(state.update).toHaveBeenCalledTimes(2);
});

test("settings can clear the birthday and guard navigation until saved", async () => {
	state.birthday = "02-29";
	const user = open("en");
	expect(button("Birthday")).toHaveTextContent("Feb 29");
	expect(screen.getByLabelText("Day")).not.toBeVisible();
	await user.click(button("Clear birthday"));
	expect(state.dirty).toHaveBeenLastCalledWith(true);
	await user.click(button("Save"));
	expect(state.update).toHaveBeenCalledWith({ birthday: null });
	await waitFor(() => expect(state.dirty).toHaveBeenLastCalledWith(false));
	expect(button("Save")).toBeDisabled();
});

test("an older API without birthday support keeps photo and name editing available", async () => {
	state.birthday = undefined;
	const user = open();
	expect(screen.queryByRole("button", { name: "生日" })).toBeNull();
	pickPhoto();
	await user.click(button("撤销选择"));
	expect(button("保存")).toBeDisabled();
	expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local");
	expect(state.upload).not.toHaveBeenCalled();
	expect(state.update).not.toHaveBeenCalled();
});

test("an updated owner response reveals the birthday without replacing a local nickname draft", async () => {
	state.birthday = undefined;
	const view = () => (
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<ProfileEditor />
		</I18nextProvider>
	);
	const { rerender } = render(view());
	expect(screen.queryByRole("combobox", { name: "月" })).toBeNull();
	fireEvent.change(screen.getByLabelText("昵称"), { target: { value: "小河" } });
	state.birthday = "11-03";
	rerender(view());
	expect(screen.getByLabelText("月")).toHaveValue("11");
	expect(screen.getByLabelText("日")).toHaveValue("03");
	expect(screen.getByLabelText("昵称")).toHaveValue("小河");
});

test("a missing birthday acknowledgement never reports success", async () => {
	const user = open();
	state.update.mockResolvedValueOnce({});
	await user.click(button("生日"));
	await user.selectOptions(screen.getByLabelText("月"), "05");
	await user.selectOptions(screen.getByLabelText("日"), "01");
	await user.click(button("保存"));
	expect(screen.getByRole("alert")).toHaveTextContent("没保存成功");
	expect(screen.queryByRole("status")).toBeNull();
	expect(screen.getByLabelText("月")).toHaveValue("05");
});

test("birthday uses a keyboard disclosure and keeps the picker open when cleared", async () => {
	const user = open();
	const toggle = button("生日");
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	toggle.focus();
	await user.keyboard("{Enter}");
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	await user.tab();
	expect(screen.getByLabelText("月")).toHaveFocus();
	await user.selectOptions(screen.getByLabelText("月"), "02");
	await user.selectOptions(screen.getByLabelText("日"), "29");
	expect(toggle).toHaveTextContent("2月29日");
	await user.click(button("清除生日"));
	expect(toggle).toHaveFocus();
	expect(screen.getByLabelText("月")).toBeVisible();
	expect(screen.getByLabelText("日")).toHaveValue("");
	await user.keyboard(" ");
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(screen.queryByRole("combobox")).toBeNull();
});

test("existing photo wins, changing the selection is local and undo restores it", async () => {
	state.person.avatarUrl = "/me.png";
	const user = open("en");
	const preview = () => button("Change photo").querySelector("img");
	expect(preview()).toHaveAttribute("src", "/me.png");
	expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
	const first = button("Portrait 1");
	await user.click(first);
	expect(first).toHaveAttribute("aria-pressed", "true");
	expect(preview()).toHaveAttribute("src", PERSON_PRESETS[0]);
	expect(button("Save")).toBeEnabled();
	await user.upload(screen.getByLabelText("Avatar"), photo);
	expect(first).toHaveAttribute("aria-pressed", "false");
	expect(preview()).toHaveAttribute("src", "blob:local");
	await user.click(button("Undo selection"));
	expect(preview()).toHaveAttribute("src", "/me.png");
	expect(button("Save")).toBeDisabled();
	expect(state.upload).not.toHaveBeenCalled();
});

test("a preset is loaded only on save, and a missing asset can be retried without losing the draft", async () => {
	const load = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 404 }))
		.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }));
	vi.stubGlobal("fetch", load);
	const user = open();
	const before = personPreset(state.person.id);
	expect(button("设置头像").querySelector("img")).toHaveAttribute("src", before);
	const index = PERSON_PRESETS.findIndex((src) => src !== before);
	const preset = button(`预设头像 ${index + 1}`);
	await user.click(preset);
	expect(load).not.toHaveBeenCalled();
	expect(state.upload).not.toHaveBeenCalled();
	await user.click(button("保存"));
	expect(load).toHaveBeenCalledWith(PERSON_PRESETS[index]);
	expect(state.upload).not.toHaveBeenCalled();
	expect(screen.getByRole("alert")).toHaveTextContent("头像上传失败");
	expect(preset).toHaveAttribute("aria-pressed", "true");
	await user.click(button("保存"));
	expect(state.upload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "image/png", size: 3 }));
	expect(state.upload.mock.calls[0]?.[0]).toBeInstanceOf(File);
	expect(state.update).not.toHaveBeenCalled();
});

test.each(PERSON_PRESETS)("a saved portrait reopens selected without uploading it again (%s)", async (src) => {
	const file = resolve(
		import.meta.dirname,
		"../../../../../../packages/ui/components/src/avatar/portraits",
		basename(src),
	);
	const hash = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
	state.person.avatarUrl = `https://cdn.example/files/avatars/account/${hash}.png?v=${hash.slice(0, 12)}`;
	const user = open();
	const active = screen.getByRole("button", { pressed: true });
	expect(active.querySelector("img")).toHaveAttribute("src", src);
	await user.click(active);
	expect(button("保存")).toBeDisabled();
	await user.click(button(src === PERSON_PRESETS[0] ? "预设头像 2" : "预设头像 1"));
	expect(button("保存")).toBeEnabled();
	await user.click(active);
	expect(button("保存")).toBeDisabled();
	expect(state.upload).not.toHaveBeenCalled();
});

test.each([
	"/photos/account/b82c4a0ceb6103fe.png",
	"/files/avatars/account/custom.png?next=/avatars/account/b82c4a0ceb6103fe.png",
	"/files/avatars/account/b82c4a0ceb6103fe.png.jpg",
	"/files/avatars/account/0123456789abcdef.png",
])("custom image stays untouched for unrelated URL %s", (url) => {
	state.person.avatarUrl = url;
	open();
	expect(button("更换头像").querySelector("img")).toHaveAttribute("src", url);
	expect(screen.queryByRole("button", { pressed: true })).toBeNull();
});
