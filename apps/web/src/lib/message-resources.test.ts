import type { Attachment } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { describe, expect, test } from "vitest";
import { appendLocalCopyLinks, formatLocalCopyLink } from "../app/local-chat-copy.ts";
import { resolveMessageResources } from "./message-resources.ts";

const OWNER_ID = "person_owner";
const OTHER_ID = "person_other";
const BOT_ID = "bot_1";
const CONNECTION_ID = "conn_local_1";
const LOCAL_PATH = "~/Yonder/0123456789abcdef0123456789abcdef/report.xlsx";

function makeMessage(overrides: Partial<CachedMessage> = {}): CachedMessage {
	return {
		id: "msg_1",
		conversationId: "conv_1",
		senderId: OWNER_ID,
		senderKind: "person",
		type: "text",
		body: "",
		attachments: [],
		createdAt: "2027-01-01T00:00:00.000Z",
		version: 1,
		...overrides,
	} as CachedMessage;
}

describe("resolveMessageResources", () => {
	test("normalizes uploaded attachments with source chat_attachment and deduplicates by id", () => {
		const first: Attachment = {
			id: "att_1",
			name: "notes.md",
			kind: "file",
			mimeType: "text/markdown",
			size: 100,
		};
		const duplicate: Attachment = {
			id: "att_1",
			name: "notes-duplicate.md",
			kind: "file",
			mimeType: "text/markdown",
			size: 200,
		};
		const second: Attachment = {
			id: "att_2",
			name: "image.png",
			kind: "image",
			mimeType: "image/png",
			size: 512,
		};

		const resolved = resolveMessageResources(makeMessage({ attachments: [first, duplicate, second] }), OWNER_ID);

		expect(resolved.attachments).toEqual([first, second]);
		expect(resolved.local).toBeUndefined();
		expect(resolved.hasUnverifiedLegacyLinks).toBe(false);
		expect(
			resolved.items.map((item) => ({ id: item.ref.id, source: item.ref.source, name: item.displayName })),
		).toEqual([
			{ id: "att_1", source: "chat_attachment", name: "notes.md" },
			{ id: "att_2", source: "chat_attachment", name: "image.png" },
		]);
	});

	test("resolves owner self-sent legacy yonder-file body links and marks hasUnverifiedLegacyLinks", () => {
		const link = formatLocalCopyLink(CONNECTION_ID, LOCAL_PATH);
		const body = appendLocalCopyLinks("看看这个表格", [link]);

		const resolved = resolveMessageResources(makeMessage({ body }), OWNER_ID);

		expect(resolved.local).toEqual({
			body: "看看这个表格",
			files: [{ connectionId: CONNECTION_ID, path: LOCAL_PATH, name: "report.xlsx" }],
		});
		expect(resolved.hasUnverifiedLegacyLinks).toBe(true);
		expect(resolved.items).toHaveLength(1);
		expect(resolved.items[0]?.ref.source).toBe("device_file");
		expect(resolved.items[0]?.unverifiedLegacyReference).toBe(true);
		expect(resolved.items[0]?.legacyOrigin).toBe("device_link");
	});

	test("does not extract local links for non-owner, bot, questionCard, or options messages", () => {
		const link = formatLocalCopyLink(CONNECTION_ID, LOCAL_PATH);
		const body = appendLocalCopyLinks("附件", [link]);

		const cases = [
			makeMessage({ senderId: OTHER_ID, body }),
			makeMessage({ senderId: BOT_ID, senderKind: "bot", body }),
			makeMessage({ body, questionCard: { questions: [], state: "open", version: 1 } }),
			makeMessage({ body, options: ["Option A"] }),
		];

		for (const message of cases) {
			const resolved = resolveMessageResources(message, OWNER_ID);
			expect(resolved.local).toBeUndefined();
			expect(resolved.items).toEqual([]);
			expect(resolved.hasUnverifiedLegacyLinks).toBe(false);
		}
	});

	test("does not extract plain inline file paths from message body", () => {
		const resolved = resolveMessageResources(makeMessage({ body: "请看 C:\\Users\\demo\\report.xlsx" }), OWNER_ID);

		expect(resolved.local).toBeUndefined();
		expect(resolved.items).toEqual([]);
		expect(resolved.hasUnverifiedLegacyLinks).toBe(false);
	});
});
