// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../../app/ask-main-bot.tsx";
import { RecordFeed } from "./record-feed.tsx";
import { useRecords } from "./records-api.ts";

const calls = vi.hoisted(() => ({
	records: [] as PersonalRecord[],
	open: vi.fn(),
	ask: vi.fn(),
	add: vi.fn(),
	query: vi.fn(),
	change: vi.fn(),
}));
vi.mock("./records-api.ts", () => ({
	useRecords: (query: unknown) => {
		calls.query(query);
		return { records: calls.records };
	},
	useRecordActions: () => ({ change: { mutate: calls.change } }),
}));
vi.mock("@yonder/ui-data", () => ({ usePerson: () => ({ displayName: "Me" }) }));
vi.mock("../message-attachments.tsx", () => ({ MessageAttachments: () => null }));
const load = vi.hoisted(() => vi.fn());
vi.mock("../../preview/use-attachment-blob.ts", () => ({ useAttachmentBlob: () => ({ load }) }));

const i18n = createI18n("zh-CN");
const sample: PersonalRecord = {
	id: "note:1",
	at: "2025-12-15T09:12:02",
	kind: "note",
	title: "Sample",
	tags: [],
	attachments: [],
	pinned: false,
	saved: true,
};
function Feed({ botName }: { botName: string }) {
	const page = useRecords({ view: "home", limit: 40 });
	return <RecordFeed botName={botName} page={page} onOpen={calls.open} onAdd={calls.add} />;
}
function mount(...records: PersonalRecord[]) {
	return mountAs("小未", ...records);
}
function mountAs(botName: string, ...records: PersonalRecord[]) {
	calls.records = records;
	return render(
		<I18nextProvider i18n={i18n}>
			<AskMainBotProvider value={calls.ask}>
				<Feed botName={botName} />
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

test("empty home has a single writing prompt and hands selected photos to a draft", () => {
	const { container } = mount();
	expect(calls.query.mock.calls).toEqual([[{ view: "home", limit: 40 }]]);
	expect(screen.getByText("记下第一件小事")).toBeVisible();
	expect(container.querySelector('.record-blank > svg[data-tab-icon="memory"]')).toHaveAttribute("fill", "none");
	fireEvent.click(screen.getByRole("button", { name: "记一条" }));
	expect(calls.add).toHaveBeenCalledOnce();
	const picker = container.querySelector<HTMLInputElement>('input[type="file"]');
	if (!picker) throw new Error("missing media input");
	const open = vi.spyOn(picker, "click");
	fireEvent.click(screen.getByRole("button", { name: "拍照或选图" }));
	expect(open).toHaveBeenCalledOnce();
	const photo = new File(["photo"], "snapshot.jpg", { type: "image/jpeg" });
	fireEvent.change(picker, { target: { files: [photo] } });
	expect(calls.add).toHaveBeenLastCalledWith([photo]);
});

test("a recurring plan opens as one card with two items and can be unpinned from its context action", () => {
	const plan: PersonalRecord = {
		...sample,
		id: "item:sch_1",
		kind: "item",
		title: "Week",
		updatedAt: "2025-12-20T10:00:00",
		pinned: true,
		state: "paused",
		saved: false,
		itemId: "run",
		text: "Preamble\n**Monday**\n- First event\n- Second event\n- Later event",
		schedule: { kind: "weekly", weekdays: [1], atTime: "09:00:00", timezone: "Asia/Shanghai" },
	};
	const { container } = mount(plan);
	expect(container.querySelector(".record-open time")).toHaveAttribute("datetime", plan.updatedAt);
	expect(screen.getByText("First event")).toBeTruthy();
	expect(screen.getByText("Second event")).toBeTruthy();
	expect(screen.queryByText(/Preamble|Later event/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "问小未" }));
	expect(calls.ask).toHaveBeenCalledWith({ title: plan.title, text: plan.text, preserveQuote: true }, true);
	expect(calls.open).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "查看安排" }));
	expect(calls.open).toHaveBeenCalledWith(plan);
	const card = screen.getByRole("button", { name: /Week/ });
	fireEvent.click(card);
	expect(calls.open).toHaveBeenCalledWith(plan);
	fireEvent.contextMenu(card);
	fireEvent.click(screen.getByRole("button", { name: "取消固定" }));
	expect(calls.change).toHaveBeenCalledWith({ id: plan.id, pinned: false }, expect.anything());
});

test("pinned and saved cards share a layout without duplicating a note's automatic headline", () => {
	const first = { ...sample, pinned: true, title: "出差", text: "出差\n周五出发\n周日回来" };
	const second = { ...sample, pinned: true, id: "note:2", title: "车次", text: "车次" };
	const third = { ...sample, id: "note:3", title: "收件人", text: "收件人" };
	mount(first, second, third, second);
	expect(screen.getAllByRole("article")).toHaveLength(3);
	expect(screen.getByRole("region", { name: "固定" })).toHaveTextContent("车次");
	expect(screen.getByText("出差").closest("article")?.textContent?.match(/出差/g)).toHaveLength(1);
	expect(screen.getAllByRole("button", { name: "问小未" })).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", { name: "问小未" }));
	expect(calls.ask).toHaveBeenCalledWith({ title: first.title, text: first.text, preserveQuote: true }, true);
	fireEvent.click(screen.getByRole("button", { name: "收件人" }));
	expect(calls.open).toHaveBeenCalledWith(third);
	const [unpin] = screen.getAllByRole("button", { name: "取消固定，保留重点" });
	if (!unpin) throw new Error("missing pin control");
	fireEvent.click(unpin);
	fireEvent.click(screen.getByRole("button", { name: "取消固定" }));
	expect(calls.change).toHaveBeenCalledWith({ id: first.id, pinned: false }, expect.anything());
});

test.each(["photo", "recording", "note"] as const)(
	"a %s shows its own time once and retains the save date as a tooltip",
	(kind) => {
		const record: PersonalRecord = {
			...sample,
			kind,
			title: "Automatic photo filename",
			...(kind === "recording" ? { text: "Recording summary", durationMs: 7722000 } : {}),
			savedAt: "2025-12-24T00:26:14",
			attachments:
				kind === "recording"
					? []
					: [{ id: "a", kind: kind === "photo" ? "image" : "file", name: "A", size: 20, mimeType: "image/jpeg" }],
		};
		const { container } = mount(record);
		expect(screen.queryByText("Recording summary")).toBeNull();
		if (kind === "photo") expect(screen.queryByText("Automatic photo filename")).toBeNull();
		expect(container.querySelectorAll("time")).toHaveLength(1);
		const time = screen.getByText("2025年12月15日");
		expect(time).toHaveAttribute("datetime", record.at);
		expect(time).toHaveAttribute("title", expect.stringContaining("2025年12月24日"));
		if (kind === "recording") expect(screen.getByText("录音 · 2:08:42")).toBeVisible();
		fireEvent.click(time);
		expect(calls.open).toHaveBeenCalledWith(record);
	},
);

test("long-press unpin keeps a legacy pin-only source as an ordinary saved record", () => {
	const recording: PersonalRecord = {
		...sample,
		id: "recording:s",
		kind: "recording",
		title: "Original",
		saved: false,
		pinned: true,
	};
	mount(recording);
	fireEvent.contextMenu(screen.getByRole("button", { name: /Original/ }));
	fireEvent.click(screen.getByRole("button", { name: "取消固定" }));
	expect(calls.change).toHaveBeenCalledWith({ id: recording.id, pinned: false, saved: true }, expect.anything());
});

test("saved sources keep the original date and verified name without a repeated date", () => {
	const at = "2025-05-06T16:45:00";
	const { container } = mount({
		...sample,
		kind: "memory",
		id: "memory:source",
		connector: "wechat-history",
		at,
		savedAt: "2025-05-12T20:00:00",
	});
	expect(screen.getByText("微信")).toBeVisible();
	expect(container.querySelector(".record-open time")).toHaveAttribute("datetime", at);
	expect(container.querySelector(".record-meta time")).toBeNull();
	expect(container.querySelector(".record-meta")).toHaveTextContent(/^微信$/);
});

test("a document shows its Markdown heading once and preserves paragraph breaks", () => {
	const title = "周末安排";
	const { container } = mount({ ...sample, kind: "file", title, text: `# ${title}\n\n准备材料。\n\n周六出发。` });
	expect(container.querySelector(".record-caption")?.textContent).toBe("准备材料。\n周六出发。");
	expect(container.querySelector(".record-meta")).toBeNull();
	expect(screen.getByText(title)).toBeVisible();
});

test("an updated pinned note uses its original date and separates Latin Bot names", () => {
	const { container } = mountAs("Jarvis", {
		...sample,
		pinned: true,
		updatedAt: "2025-12-20T10:00:00",
		text: "出差安排",
	});
	expect(container.querySelector(".record-open time")).toHaveAttribute("datetime", sample.at);
	expect(screen.getByRole("button", { name: "问 Jarvis" })).toBeVisible();
});

test.each(["https://example.com", "去这里 https://example.com，明天见"])(
	"saved notes link inline only once: %s",
	(text) => {
		mount({ ...sample, text, title: text, url: "https://example.com" });
		const link = screen.getByRole("link");
		expect(link).toHaveAttribute("href", "https://example.com");
		expect(link).toHaveTextContent("https://example.com");
		expect(link.closest("button")).toBeNull();
		expect(link).toHaveAttribute("rel", "noreferrer noopener");
	},
);

test("voice-only notes play directly from the saved card without exposing a file name", async () => {
	const play = vi.fn();
	load.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(16044) });
	vi.stubGlobal(
		"AudioContext",
		class {
			state = "running";
			resume = async () => {};
			close = async () => {};
			decodeAudioData = async () => ({});
			createBufferSource = () => ({ connect: vi.fn(), start: play });
		},
	);
	mount({
		...sample,
		title: "voice.wav",
		attachments: [{ id: "a", kind: "audio", name: "voice.wav", mimeType: "audio/wav", size: 16044 }],
	});
	expect(screen.queryByText("voice.wav")).toBeNull();
	expect(screen.getByRole("button", { name: "语音" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: /播放语音.*1″/ }));
	await waitFor(() => expect(play).toHaveBeenCalledOnce());
	expect(calls.open).not.toHaveBeenCalled();
});
