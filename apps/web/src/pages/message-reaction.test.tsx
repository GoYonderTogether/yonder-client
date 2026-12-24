// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MessageReaction } from "./message-reaction.tsx";

const i18n = createI18n("zh-CN");
const view = (value?: string) => (
	<I18nextProvider i18n={i18n}>
		<MessageReaction value={value} />
	</I18nextProvider>
);

afterEach(() => vi.unstubAllGlobals());

test("five distinct stills on opening history; other emoji keep their original meaning", () => {
	const result = render(view("👍"));
	const stills = new Set<string>();
	for (const emoji of ["👍", "❤️", "😄", "😮", "💪"]) {
		const historical = render(view(emoji));
		const src = historical.container.querySelector("img")?.src ?? "";
		expect(src).toMatch(/^data:image\/svg\+xml,/);
		expect(decodeURIComponent(src)).not.toContain("@keyframes");
		stills.add(src);
		historical.unmount();
	}
	expect(stills.size).toBe(5);
	result.rerender(view("🤝"));
	expect(result.container.textContent).toBe("🤝");
	expect(result.container.querySelector("button")).toBeNull();
	result.unmount();
});

test("a new reaction plays once, replays on request and stays still when history is mounted again", () => {
	const create = vi.fn().mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:again");
	const revoke = vi.fn();
	vi.stubGlobal("URL", { createObjectURL: create, revokeObjectURL: revoke });
	const result = render(view());
	result.rerender(view("👍"));
	const button = result.getByRole("button", { name: "重播 Bot 表情 · 收到" });
	expect(button.querySelector("img")?.getAttribute("src")).toBe("blob:first");
	result.rerender(view("👍"));
	expect(create).toHaveBeenCalledTimes(1);
	fireEvent.click(button);
	expect(button.querySelector("img")?.getAttribute("src")).toBe("blob:again");
	expect(revoke).toHaveBeenCalledWith("blob:first");
	result.unmount();
	expect(revoke).toHaveBeenCalledWith("blob:again");
	const history = render(view("👍"));
	expect(create).toHaveBeenCalledTimes(2);
	history.unmount();
});

test("reduced motion keeps the final pose on arrival and tap", () => {
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	const result = render(view());
	result.rerender(view("❤️"));
	fireEvent.click(result.getByRole("button"));
	expect(result.container.querySelector("img")?.src).toMatch(/^data:/);
	result.unmount();
});

test("changing the reaction after reducing motion releases the preceding animated face", () => {
	const revoke = vi.fn();
	vi.stubGlobal("URL", { createObjectURL: () => "blob:first", revokeObjectURL: revoke });
	const result = render(view());
	result.rerender(view("👍"));
	expect(result.container.querySelector("img")?.getAttribute("src")).toBe("blob:first");
	vi.stubGlobal("matchMedia", () => ({ matches: true }));
	result.rerender(view("❤️"));
	const img = result.getByRole("button", { name: "重播 Bot 表情 · 喜欢" }).querySelector("img");
	expect(decodeURIComponent(img?.getAttribute("src") ?? "")).toContain("love-shell");
	expect(revoke).toHaveBeenCalledWith("blob:first");
	result.unmount();
});
