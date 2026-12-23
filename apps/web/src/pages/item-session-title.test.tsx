// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { ProductLinkContext, productTarget } from "../app/product-links.ts";
import { ItemSessionTitle } from "./item-session-title.tsx";

const rename = vi.hoisted(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	usePerson: () => ({ id: "tester" }),
	useRenameItemSession: () => rename,
}));

beforeEach(() => {
	rename.mutate.mockClear();
	rename.isError = false;
});

const i18n = createI18n("zh-CN");
function title(canRename: boolean, text = "湖边鸟种周报") {
	return (
		<I18nextProvider i18n={i18n}>
			<ItemSessionTitle id="bird" title={text} canRename={canRename} />
		</I18nextProvider>
	);
}

test("only the editable title text opens the editor and revocation clears the draft", () => {
	const view = render(title(true));
	const heading = screen.getByRole("heading", { name: "湖边鸟种周报" });
	expect(screen.getAllByRole("button")).toHaveLength(1);
	fireEvent.click(within(heading).getByText("湖边鸟种周报"));
	const field = screen.getByRole("textbox");
	expect(document.activeElement).toBe(field);
	fireEvent.change(field, { target: { value: "私人草稿" } });
	view.rerender(title(false));
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(screen.queryByRole("button")).toBeNull();
	fireEvent.click(screen.getByText("湖边鸟种周报"));
	expect(screen.queryByRole("textbox")).toBeNull();
	view.rerender(title(true));
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(rename.mutate).not.toHaveBeenCalled();
});

test("composition cannot submit or cancel and Escape returns focus to the title", () => {
	render(title(true));
	fireEvent.click(screen.getByText("湖边鸟种周报"));
	const field = screen.getByRole("textbox");
	fireEvent.compositionStart(field);
	fireEvent.change(field, { target: { value: "周报" } });
	fireEvent.keyDown(field, { key: "Escape", isComposing: true });
	fireEvent.submit(field);
	expect(rename.mutate).not.toHaveBeenCalled();
	fireEvent.compositionEnd(field);
	expect(fireEvent.keyDown(field, { key: "Enter", keyCode: 229 })).toBe(false);
	fireEvent.keyDown(field, { key: "Escape" });
	expect(document.activeElement).toBe(screen.getByText("湖边鸟种周报"));
});

test("failed saves preserve the draft and retry normalizes whitespace within the character limit", () => {
	const view = render(title(true));
	fireEvent.click(screen.getByText("湖边鸟种周报"));
	const field = screen.getByRole("textbox") as HTMLInputElement;
	fireEvent.change(field, { target: { value: "鸟".repeat(101) } });
	fireEvent.submit(field);
	expect(rename.mutate).not.toHaveBeenCalled();
	fireEvent.change(field, { target: { value: "  白鹭   周报 " } });
	fireEvent.submit(field);
	expect(rename.mutate).toHaveBeenCalledWith({ id: "bird", title: "白鹭 周报" }, expect.anything());
	rename.isError = true;
	view.rerender(title(true));
	expect(screen.getByRole("alert")).toBeTruthy();
	expect(field.value).toBe("  白鹭   周报 ");
	fireEvent.click(screen.getByRole("button", { name: "保存" }));
	expect(rename.mutate).toHaveBeenCalledTimes(2);
});

test.each(["复盘 ", ""])("a reference stays independent of rename with prefix %j", (prefix) => {
	const open = vi.fn();
	const raw = `${prefix}[片段](https://yonderbot.net/open/recording/mtg_0123456789ABCDEFGHJKMNPQRS/80000)`;
	const { container } = render(
		<ProductLinkContext value={{ resolve: productTarget, open }}>{title(true, raw)}</ProductLinkContext>,
	);
	expect(container.querySelector("button button")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "片段" }));
	expect(open).toHaveBeenCalledTimes(1);
	expect(screen.queryByRole("textbox")).toBeNull();
	fireEvent.click(screen.getByText(prefix.trim() || "重命名事项"));
	expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe(raw);
});
