// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SharePage } from "./mount-share.tsx";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	window.history.replaceState(null, "", "/");
});

it.each([false, true])("retired /s/ links never request content (English: %s)", (en) => {
	window.history.replaceState(null, "", "/s/0123456789abcdef0123456789abcdef");
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	const { container } = render(<SharePage en={en} />);
	expect(screen.getByRole("status").textContent).toMatch(en ? /unavailable/ : /不可用/);
	expect(fetch).not.toHaveBeenCalled();
	expect(screen.queryByRole("button")).toBeNull();
	for (const href of ["/login", "/download"])
		expect(container.querySelector(`a[href="${href}"][target="_blank"][rel*="noreferrer"]`)).toBeTruthy();
});
