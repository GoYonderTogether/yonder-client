// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { Avatar, AvatarImage } from "@yonder/ui-components";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NativeAvatar } from "./avatar.tsx";

const origin = "https://isolated.example.test";
const fetcher = vi.fn();
const revoke = vi.fn();
beforeEach(() => {
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_API_BASE", origin);
	vi.stubGlobal(
		"fetch",
		fetcher.mockImplementation(async () => new Response("test", { headers: { "content-type": "image/png" } })),
	);
	vi.stubGlobal(
		"URL",
		class extends URL {
			static override createObjectURL() {
				return "blob:test";
			}
			static override revokeObjectURL(value: string) {
				revoke(value);
			}
		},
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.resetAllMocks();
});
test("native protected avatar is loaded through fetch and released on unmount", async () => {
	const view = render(
		<AvatarImage.Provider value={NativeAvatar}>
			<Avatar name="test" src="/files/avatars/example.png" />
		</AvatarImage.Provider>,
	);
	await waitFor(() => expect(view.container.querySelector("img")?.getAttribute("src")).toBe("blob:test"));
	expect(fetcher).toHaveBeenCalledWith(
		`${origin}/files/avatars/example.png`,
		expect.objectContaining({ redirect: "error", credentials: "omit" }),
	);
	view.unmount();
	expect(revoke).toHaveBeenCalledWith("blob:test");
});
test("ordinary shell and external URLs do not use the native protected route", () => {
	const normal = `${origin}/files/avatars/photo.png`;
	const external = `${origin}.other/files/avatars/photo.png`;
	const view = render(
		<>
			<Avatar name="normal" src={normal} />
			<AvatarImage.Provider value={NativeAvatar}>
				<Avatar name="external" src={external} />
			</AvatarImage.Provider>
		</>,
	);
	expect(Array.from(view.container.querySelectorAll("img"), (img) => img.src)).toEqual([normal, external]);
	expect(fetcher).not.toHaveBeenCalled();
});
