// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../../app/ask-main-bot.tsx";
import { useExternalLinks } from "../../app/use-desktop-link-preview.tsx";
import { type Idea, Stories } from "./stories.tsx";

const invoke = vi.hoisted(() => vi.fn());
const inspirationCover = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useApi: () => ({ inspirationCover }),
	useRateInspiration: () => ({ mutate: vi.fn(), isPending: false }),
}));

const url = "https://github.com/example/releases";
const story: Idea = {
	id: "r",
	title: "A release",
	body: "Notes",
	kind: "article",
	source: "GitHub",
	url,
	why: "Your interest",
	evidence: [],
	date: "2026-11-17T04:30:22Z",
};
const preview = vi.fn();
function Feed({ item }: { item: Idea }) {
	useExternalLinks(preview);
	return <Stories items={[item]} />;
}
function show(fields: Partial<Idea> = {}) {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<AskMainBotProvider value={vi.fn()}>
				<Feed item={{ ...story, ...fields }} />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

test("keeps the actual event day and publication instant distinct from recommendation time", () => {
	const publishedAt = new Date(2026, 11, 2, 3, 17).toISOString();
	show({ eventAt: "2026-11-30", publishedAt });
	expect(screen.getByText("Published 2026-12-02 03:17")).toHaveAttribute("datetime", publishedAt);
	expect(screen.getByText("Event 2026-11-30")).toHaveAttribute("datetime", "2026-11-30");
	expect(document.querySelector(`time[datetime="${story.date}"]`)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	expect(screen.getByText(/^Recommended /)).toHaveAttribute("datetime", story.date);
});

test.each(["", "2026-02-29", "2026-01-01T13:00", "yesterday"])(
	"no publication time is inferred from the feed or an ambiguous date %j",
	(publishedAt) => {
		show({ publishedAt });
		expect(screen.getByText("Publication date unverified")).toBeVisible();
		expect(document.querySelector("article time")).toBeNull();
	},
);

test.each(["iPhone", "Android"])("%s opens the source inside the app exactly once; votes never open it", async (ua) => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
	show();
	fireEvent.click(screen.getByRole("button", { name: "Like" }));
	expect(fireEvent.click(screen.getByText("GitHub"))).toBe(false);
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledExactlyOnceWith("open_external_preview_in_browser", { url, inApp: true }),
	);
	expect(preview).not.toHaveBeenCalled();
});

test("a desktop click enters the existing dismissible preview", () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Macintosh");
	show();
	expect(fireEvent.click(screen.getByText(story.title))).toBe(false);
	expect(preview).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ page: expect.objectContaining({ desktopHeader: "browser", title: "github.com" }) }),
		expect.anything(),
	);
	expect(invoke).not.toHaveBeenCalled();
});

test.each([
	["video", "https://www.bilibili.com/video/BV1xx411c7mD", 640, 360],
	["article", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567", 360, 640],
] as const)(
	"a %s cover uses the owner's media, keeps its shape and opens the original",
	async (kind, url, width, height) => {
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const revoke = vi.fn();
		vi.stubGlobal(
			"URL",
			class extends URL {
				static override createObjectURL = () => "blob:cover";
				static override revokeObjectURL = revoke;
			},
		);
		inspirationCover.mockResolvedValueOnce(new Blob(["cover"], { type: "image/webp" }));
		show({ kind, url, image: "/v1/inspiration/r/cover" });
		await waitFor(() => expect(document.querySelector('img[src="blob:cover"]')).toBeVisible());
		expect(inspirationCover).toHaveBeenCalledExactlyOnceWith("r", expect.any(AbortSignal));
		const image = document.querySelector('img[src="blob:cover"]');
		if (!image) throw Error("cover missing");
		Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } });
		fireEvent.load(image);
		expect(image.parentElement?.hasAttribute("data-portrait")).toBe(height > width);
		expect(!!image.parentElement?.querySelector("svg")).toBe(kind === "video");
		expect(image.closest("a")).toHaveAttribute("data-inspiration-source");
		fireEvent.click(image);
		fireEvent.click(screen.getByRole("button", { name: "Like" }));
		expect(open).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener,noreferrer");
		fireEvent.error(image);
		expect(image).not.toBeInTheDocument();
		expect(screen.getByRole("link")).toHaveAttribute("href", url);
		cleanup();
		expect(revoke).toHaveBeenCalledWith("blob:cover");
	},
);

test.each(["https://example.com/track", "/v1/inspiration/s/cover", "/v1/local-inspiration/media/a.jpg"])(
	"an unrelated image %s cannot initiate an authenticated request",
	(image) => {
		show({ image });
		expect(inspirationCover).not.toHaveBeenCalled();
		expect(document.querySelectorAll("img")).toHaveLength(1);
	},
);

test("web article and details leave the reading page in place", () => {
	const open = vi.spyOn(window, "open").mockReturnValue(null);
	show();
	fireEvent.click(screen.getByText(story.title));
	expect(open).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener,noreferrer");
	open.mockClear();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(screen.getByText("View source"));
	expect(open).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener,noreferrer");
});
test.each(["javascript:alert(1)", "https://pass@github.com/", "https://"])("invalid source %s never opens", (url) => {
	show({ url });
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	expect(screen.queryByRole("link")).toBeNull();
});
