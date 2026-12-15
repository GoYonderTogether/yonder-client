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
function show(fields: Partial<Idea> = {}, language: "en" | "zh-CN" = "en") {
	render(
		<I18nextProvider i18n={createI18n(language)}>
			<AskMainBotProvider value={vi.fn()}>
				<Feed item={{ ...story, ...fields }} />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

test("daily labels respect local midnight while details retain source, event and recommendation times", () => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 11, 16, 0, 2));
	const publishedAt = new Date(2026, 11, 15, 23, 59).toISOString();
	const date = new Date(2026, 11, 16, 0, 1).toISOString();
	show({ eventAt: "2026-11-30", publishedAt, date }, "zh-CN");
	expect(screen.getByText("昨天发布")).toHaveAttribute("datetime", publishedAt);
	expect(screen.getByText("事件时间 2026-11-30")).toHaveAttribute("datetime", "2026-11-30");
	expect(document.querySelector(`time[datetime="${date}"]`)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "更多" }));
	expect(screen.getByText("原文发布 2026-12-15 23:59")).toHaveAttribute("datetime", publishedAt);
	expect(screen.getByText("推荐于 2026-12-16 00:01")).toHaveAttribute("datetime", date);
	expect(screen.getAllByText("事件时间 2026-11-30")).toHaveLength(2);
});

test.each([
	["2026-12-16", "今天发布"],
	["2026-12-15", "昨天发布"],
	["2026-12-09", "12月9日发布"],
	["2025-12-09", "2025年12月9日发布"],
])("publisher calendar date %s is not shifted across zones", (publishedAt, text) => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date(2026, 11, 16, 0, 2));
	show({ publishedAt }, "zh-CN");
	expect(screen.getByText(text)).toHaveAttribute("datetime", publishedAt);
});

test.each(["", "2026-02-29", "2026-01-01T13:00", "yesterday"])(
	"invalid publication date %j falls back to a labeled curation day",
	(publishedAt) => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 11, 16, 0, 2));
		const date = new Date(2026, 11, 16, 0, 1).toISOString();
		show({ publishedAt, date }, "zh-CN");
		expect(screen.getByText("今天整理")).toHaveAttribute("datetime", date);
		expect(screen.queryByText(/发布/)).toBeNull();
	},
);

test("an undated post has no time label", () => {
	show({ date: "" });
	expect(document.querySelector("time")).toBeNull();
	expect(screen.queryByText(/unverified/i)).toBeNull();
});

test.each([
	"https://www.bilibili.com/video/BV1xx411c7mD",
	"https://www.xiaohongshu.com/explore/0123456789abcdef01234567",
])("shows the original title once in details for %s", (url) => {
	const title = "去发掘一座城市的早餐地图，沿着河边走，一路吃到老街深处的那家包子铺";
	show({ url, kind: "video", evidence: [title] });
	expect(screen.getByRole("heading", { name: title })).toBeVisible();
	expect(screen.getByText(title)).toHaveClass("line-clamp-2");
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	expect(screen.getAllByText(title)).toHaveLength(2);
	expect(screen.getAllByText(title)[1]).not.toHaveClass("line-clamp-2");
});

test.each([
	"首页",
	"登录后继续",
	"哔哩哔哩",
	"BV1xx411c7mD",
	"0123456789abcdef01234567",
	"推广：点开",
	"https://example.com",
	"GitHub",
])("keeps the short title for invalid source title %s", (title) => {
	show({ evidence: [title] });
	expect(screen.getByRole("heading", { name: story.title })).toBeVisible();
});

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
