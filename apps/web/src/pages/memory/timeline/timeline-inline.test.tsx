// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { type Ref, useImperativeHandle } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { EntryDrawer } from "../memory-drawer.tsx";
import { entry } from "../memory-timeline-fixture.ts";
import { TimelineInline } from "./timeline-inline.tsx";
import { brandOfQuoteSource } from "./timeline-quote.tsx";

const seekTo = vi.fn();
vi.mock("../../item-meeting-audio.tsx", () => ({
	MeetingAudio({ ref }: { ref: Ref<{ seekTo: (time: number) => void }> }) {
		useImperativeHandle(ref, () => ({ seekTo }));
		return null;
	},
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	usePerson: () => ({ id: "owner" }),
	useMeeting: () => ({
		isFetchedAfterMount: true,
		isError: false,
		data: {
			segments: [{ durationMs: 4000 }],
			batches: [],
			audioRetained: true,
			transcript: "00:00:01.550–00:00:02.500 归属待确认：Keep the opening.",
		},
	}),
}));

test("source labels distinguish an app from a Yonder conversation about that app", () => {
	expect(brandOfQuoteSource("QQ 邮箱 · 通知")).toBe("qq-mail");
	expect(brandOfQuoteSource("Yonder · QQ 邮箱")).toBeUndefined();
	expect(brandOfQuoteSource("Family · WeChat")).toBe("wechat");
	expect(brandOfQuoteSource("微信 · 小王")).toBe("wechat");
	expect(brandOfQuoteSource("Yonder · 微信")).toBeUndefined();
	expect(brandOfQuoteSource("小未 · 微信")).toBeUndefined();
	expect(brandOfQuoteSource("询问微信记录")).toBeUndefined();
});
test("the inline recording opens the original and the detail seeks to a supplied timestamp", () => {
	const source = { kind: "meeting" as const, meetingId: "meeting", title: "Reading", target: null, count: 1 };
	const event = entry("item", "note", "A short reading", {
		sources: [source],
		materials: [
			{
				id: "reading",
				kind: "doc",
				label: "Outline",
				attachment: null,
				detail: null,
				url: "https://example.com/outline",
			},
		],
		people: [{ name: "Robin", avatarUrl: null }],
	});
	const actions = {
		open: null,
		flash: null,
		onToggle: vi.fn(),
		onLink: vi.fn(),
		onSource: vi.fn(),
		onPreview: vi.fn(),
		onDelete: vi.fn(),
		deleting: null,
		deleteError: null,
	};
	const i18n = createI18n("en");
	const view = render(
		<I18nextProvider i18n={i18n}>
			<TimelineInline entry={event} actions={actions} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("link", { name: "Outline" })).toHaveAttribute("href", "https://example.com/outline");
	fireEvent.click(screen.getByRole("button", { name: "Reading" }));
	expect(actions.onSource).toHaveBeenCalledWith(null, "meeting", "Reading");
	view.rerender(
		<I18nextProvider i18n={i18n}>
			<EntryDrawer entry={event} actions={actions} />
		</I18nextProvider>,
	);
	expect(screen.queryByText("Robin")).toBeNull();
	const excerpt = screen.getByRole("button", { name: /Keep the opening\./ });
	expect(excerpt).toBeEnabled();
	fireEvent.click(excerpt);
	expect(seekTo).toHaveBeenCalledTimes(1);
	expect(seekTo).toHaveBeenCalledWith(1550);
});
