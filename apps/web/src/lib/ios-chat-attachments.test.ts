import { afterEach, expect, test, vi } from "vitest";
import { pickIphoneAttachments } from "./ios-chat-attachments.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
	invoke,
	Channel: class {
		onmessage: (value: unknown) => void;
		constructor(onmessage: (value: unknown) => void) {
			this.onmessage = onmessage;
		}
	},
}));

afterEach(() => {
	invoke.mockReset();
});

const plugin = "plugin:yonder-ios-chat-attachments|";
const document = { index: 0, name: "测试原件.bin", mime: "application/octet-stream" };

async function pickDocument(signal: AbortSignal, take: () => Promise<number[]>) {
	invoke.mockImplementation(async (name, args) => {
		if (name === `${plugin}pick`) {
			args.result.onmessage({ importing: true });
			args.result.onmessage({ files: [document] });
		} else if (name === `${plugin}take`) return take();
	});
	return pickIphoneAttachments({
		documents: true,
		camera: false,
		photoIds: undefined,
		limit: 1,
		signal,
		onImport: vi.fn(),
	});
}

test("keeps the selected document's bytes and releases the same picker session", async () => {
	const bytes = [0, 255, 13, 10, 128];
	const { files, issue } = await pickDocument(new AbortController().signal, async () => bytes);
	expect(issue).toBeUndefined();
	expect(files).toHaveLength(1);
	expect(files[0]).toMatchObject({ name: document.name, type: document.mime });
	if (!files[0]) throw new Error("expected selected file");
	expect(new Uint8Array(await files[0].arrayBuffer())).toEqual(new Uint8Array(bytes));
	const session = invoke.mock.calls[0]?.[1].session;
	expect(invoke).toHaveBeenCalledWith(`${plugin}take`, { session, index: 0 });
	expect(invoke).toHaveBeenCalledWith(`${plugin}release`, { session });
});

test.each(["resolve", "reject"])("drops a late document take after cancellation (%s)", async (outcome) => {
	const controller = new AbortController();
	const picked = await pickDocument(controller.signal, async () => {
		controller.abort();
		if (outcome === "reject") throw new Error("session released");
		return [1, 2, 3];
	});
	expect(picked).toEqual({ files: [] });
	expect(invoke.mock.calls.map(([name]) => name)).toEqual(["pick", "take", "release"].map((name) => plugin + name));
});
