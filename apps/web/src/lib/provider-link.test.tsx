// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { interceptExternalLinks } from "./document-navigation.ts";
import { openProviderLink, ProviderLink } from "./provider-link.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});
test.each(["iPhone", "Macintosh"])(
	"%s opens the system browser once, outside of the desktop preview",
	async (userAgent) => {
		vi.stubGlobal("__TAURI_INTERNALS__", {});
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
		const follow = vi.fn();
		const stop = interceptExternalLinks(follow, true);
		const url = "https://console.amap.com/dev/key/app";
		try {
			render(
				<I18nextProvider i18n={createI18n("en")}>
					<ProviderLink href={url}>Open</ProviderLink>
				</I18nextProvider>,
			);
			fireEvent.click(screen.getByRole("link"));
			await waitFor(() => expect(invoke).toHaveBeenCalledExactlyOnceWith("open_external_link", { url }));
			expect(follow).not.toHaveBeenCalled();
		} finally {
			stop();
		}
	},
);
test.each(["javascript:alert(1)", "https://abc@localhost/", "http://example.com/"])(
	"rejects invalid provider link %s",
	async (url) => {
		await expect(openProviderLink(url)).rejects.toThrow("invalid_provider_url");
		expect(invoke).not.toHaveBeenCalled();
	},
);
