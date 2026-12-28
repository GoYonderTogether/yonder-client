// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { PERSON_PRESETS, personPreset } from "@yonder/ui-components";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PersonalSetup } from "./personal-setup.tsx";

const state = vi.hoisted(() => ({
	person: { id: "owner", handle: "test", displayName: "用户01234", avatarUrl: null as string | null },
	birthday: null as string | null | undefined,
	update: vi.fn(),
	upload: vi.fn(),
	done: vi.fn(),
	failed: false,
}));

vi.mock("@yonder/ui-data", () => ({
	useMe: () => ({
		isError: state.failed,
		data: state.failed
			? undefined
			: {
					member: state.person,
					get birthday() {
						return state.birthday;
					},
				},
	}),
	useLocalePreference: () => ({ locale: "zh-CN", setLocale: vi.fn() }),
	useUpdateMe: () => ({ mutateAsync: state.update }),
	useUploadAvatar: () => ({ mutateAsync: state.upload }),
	AvatarImageTooLargeError: class extends Error {},
}));

beforeEach(() => {
	vi.resetAllMocks();
	state.birthday = null;
	state.failed = false;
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

function open(returning = false) {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<PersonalSetup onDone={state.done} initialSkipped={!returning} initialStep={returning ? 2 : 0} />
		</I18nextProvider>,
	);
	return userEvent.setup();
}
const photo = new File(["file"], "me.jpg", { type: "image/jpeg" });
const pickPhoto = () => fireEvent.change(screen.getByLabelText("头像"), { target: { files: [photo] } });
const button = (name: string) => screen.getByRole("button", { name });

test("saves only the current answer and lets you edit a saved leap day on return", async () => {
	const user = open();
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "4");
	expect(screen.getByLabelText("昵称")).toHaveFocus();
	expect(screen.getByLabelText("昵称")).toHaveValue("");
	expect(button("继续")).toBeDisabled();
	await user.keyboard(" Lin ");
	await user.click(button("继续"));
	expect(state.update).toHaveBeenCalledWith({ displayName: "Lin" });
	const date = screen.getByLabelText("生日");
	expect(date).toHaveFocus();
	await user.keyboard("0230");
	expect(button("继续")).toBeDisabled();
	expect(screen.getByRole("alert")).toBeVisible();
	await user.keyboard("{Backspace}{Backspace}29");
	expect(date).toHaveValue("02 29");
	await user.click(button("继续"));
	expect(state.update).toHaveBeenLastCalledWith({ birthday: "02-29" });
	await user.click(button("返回"));
	expect(screen.getByLabelText("生日")).toHaveValue("02 29");
	const existing = screen.getByRole("textbox", { name: "生日" }) as HTMLInputElement;
	existing.setSelectionRange(0, 2);
	await user.keyboard("03");
	expect(existing).toHaveValue("03 29");
	await user.paste("2/9");
	expect(screen.getByLabelText("生日")).toHaveValue("02 09");
	await user.paste("1980-02-09");
	expect(button("继续")).toBeDisabled();
	await user.paste("03月21日");
	await user.click(button("继续"));
	expect(state.update).toHaveBeenLastCalledWith({ birthday: "03-21" });
	await user.click(button("跳过"));
	expect(state.done).toHaveBeenCalledWith(false);
});

test("skipping discards each draft without writing it or uploading the preview", async () => {
	const user = open();
	await user.keyboard("Lin");
	await user.click(button("跳过"));
	await user.keyboard("0229");
	await user.click(button("跳过"));
	expect(button("设置头像")).toBeEnabled();
	pickPhoto();
	expect(button("更换头像")).toBeEnabled();
	await user.click(button("跳过"));
	expect(state.update).not.toHaveBeenCalled();
	expect(state.upload).not.toHaveBeenCalled();
	expect(state.done).toHaveBeenCalledWith(true);
	cleanup();
	expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local");
});

test("server without birthday support goes straight to the photo and back to name", async () => {
	state.birthday = undefined;
	const user = open();
	await user.click(button("跳过"));
	expect(button("设置头像")).toBeVisible();
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "3");
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
	await user.click(button("返回"));
	expect(screen.getByLabelText("昵称")).toHaveFocus();
});

test("unacknowledged dates and failed uploads stay on the same step for retry", async () => {
	const user = open();
	await user.click(button("跳过"));
	await user.keyboard("1110");
	state.update.mockResolvedValueOnce({});
	await user.click(button("继续"));
	expect(screen.getByRole("alert")).toBeVisible();
	expect(screen.getByLabelText("生日")).toHaveValue("11 10");
	await user.click(button("继续"));
	pickPhoto();
	state.upload.mockRejectedValueOnce(new Error("offline"));
	await user.click(button("继续"));
	expect(screen.getByRole("alert")).toHaveTextContent("头像上传失败");
	expect(state.done).not.toHaveBeenCalled();
	await user.click(button("继续"));
	expect(state.upload).toHaveBeenLastCalledWith(photo);
	expect(state.done).toHaveBeenCalledWith(false);
});

test("a returning user keeps earlier answers when skipping the portrait", async () => {
	const user = open(true);
	await user.click(button("跳过"));
	expect(state.done).toHaveBeenCalledWith(false);
});
test("a failed load can be skipped", async () => {
	state.failed = true;
	const user = open();
	expect(screen.getByRole("alert")).toHaveTextContent("暂时无法读取");
	await user.click(button("跳过"));
	expect(state.done).toHaveBeenCalledWith(true);
});

test("a pending save locks navigation and rejects duplicate submissions", async () => {
	const user = open();
	await user.keyboard("Lin");
	const submit = button("继续");
	state.update.mockReturnValueOnce(new Promise(() => {}));
	await user.click(submit);
	expect(submit).toBeDisabled();
	expect(button("跳过")).toBeDisabled();
	await user.click(submit);
	expect(state.update).toHaveBeenCalledTimes(1);
});

test("an untouched default portrait can continue without reading or uploading a file", async () => {
	const load = vi.fn();
	vi.stubGlobal("fetch", load);
	const user = open(true);
	const presets = screen.getAllByRole("button", { name: /预设头像/ });
	expect(presets).toHaveLength(6);
	const initial = personPreset(state.person.id);
	expect(button("设置头像").querySelector("img")).toHaveAttribute("src", initial);
	expect(screen.getByRole("button", { pressed: true }).querySelector("img")).toHaveAttribute("src", initial);
	await user.click(button("继续"));
	expect(load).not.toHaveBeenCalled();
	expect(state.upload).not.toHaveBeenCalled();
	expect(state.done).toHaveBeenCalledWith(false);
});

test("switching between a photo and presets before skip never replaces the saved photo", async () => {
	state.person.avatarUrl = "/saved.png";
	const user = open(true);
	await user.click(button("预设头像 1"));
	expect(button("更换头像").querySelector("img")).toHaveAttribute("src", PERSON_PRESETS[0]);
	await user.click(button("撤销选择"));
	expect(button("更换头像").querySelector("img")).toHaveAttribute("src", "/saved.png");
	pickPhoto();
	await user.click(button("预设头像 2"));
	expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:local");
	await user.click(button("跳过"));
	expect(state.upload).not.toHaveBeenCalled();
	expect(state.done).toHaveBeenCalledWith(false);
});
