// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProfileEditor } from "./profile-editor.tsx";

const state = vi.hoisted(() => ({
	person: { id: "owner", handle: "test", displayName: "用户01234", avatarUrl: null },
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
