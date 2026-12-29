// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PersonalRecord } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { RecordFeed } from "./record-feed.tsx";
import { useRecords } from "./records-api.ts";

const calls = vi.hoisted(() => ({
	records: [] as PersonalRecord[],
	open: vi.fn(),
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
function Feed() {
	const page = useRecords({ view: "home", limit: 40 });
	return <RecordFeed page={page} onOpen={calls.open} onAdd={calls.add} />;
}
function mount(...records: PersonalRecord[]) {
	calls.records = records;
	return render(
		<I18nextProvider i18n={i18n}>
			<Feed />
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
		pinned: true,
		state: "paused",
		saved: false,
		itemId: "run",
		text: "Preamble\n**Monday**\n- First event\n- Second event\n- Later event",
		schedule: { kind: "weekly", weekdays: [1], atTime: "09:00:00", timezone: "Asia/Shanghai" },
	};
	mount(plan);
	expect(screen.getByText("First event")).toBeTruthy();
	expect(screen.getByText("Second event")).toBeTruthy();
	expect(screen.queryByText(/Preamble|Later event/)).toBeNull();
	expect(screen.getAllByRole("button")).toHaveLength(1);
	const card = screen.getByRole("button", { name: /Week/ });
	fireEvent.click(card);
	expect(calls.open).toHaveBeenCalledWith(plan);
	fireEvent.contextMenu(card);
	fireEvent.click(screen.getByRole("button", { name: "取消固定" }));
	expect(calls.change).toHaveBeenCalledWith({ id: plan.id, pinned: false }, expect.anything());
});

test.each(["photo", "recording", "note"] as const)(
	"the metadata outside a %s opens detail with its original time",
	(kind) => {
		const record: PersonalRecord = {
			...sample,
			kind,
			title: "Automatic photo filename",
			...(kind === "recording" ? { text: "Recording summary" } : {}),
			savedAt: "2025-12-24T00:26:14",
			attachments:
				kind === "recording"
					? []
					: [{ id: "a", kind: kind === "photo" ? "image" : "file", name: "A", size: 20, mimeType: "image/jpeg" }],
		};
		const { container } = mount(record);
		expect(screen.queryByText("Recording summary")).toBeNull();
		if (kind === "photo") expect(screen.queryByText("Automatic photo filename")).toBeNull();
		expect(container.querySelector(".record-meta time")?.getAttribute("datetime")).toBe(record.at);
		expect(container.querySelector(".record-date time")?.getAttribute("datetime")).toBe("2025-12-24");
		fireEvent.click(screen.getByText(kind === "photo" ? /拍摄/ : /09:12/));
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

test("the date gutter uses the day of saving while the source row retains the verified name and instant", () => {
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
	expect(container.querySelector(".record-date time")?.getAttribute("datetime")).toBe("2025-05-12");
	expect(container.querySelector(".record-meta time")?.getAttribute("datetime")).toBe(at);
	expect(screen.getByText(/16:45/)).toBeVisible();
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
