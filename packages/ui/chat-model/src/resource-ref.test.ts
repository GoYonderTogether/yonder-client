import type { Attachment, ResourceRef } from "@yonder/protocol";
import { describe, expect, test } from "vitest";
import { formatResourceSelectionLabel, normalizeMessageResources, resourceFromAttachment } from "./resource-ref.ts";

describe("formatResourceSelectionLabel", () => {
	test("formats all 4 selection kinds and handles undefined/empty pages", () => {
		expect(formatResourceSelectionLabel(undefined)).toBeUndefined();
		expect(formatResourceSelectionLabel({ kind: "page", pages: [] })).toBeUndefined();
		expect(formatResourceSelectionLabel({ kind: "page", pages: [3] })).toBe("第 3 页");
		expect(formatResourceSelectionLabel({ kind: "page", pages: [1, 3] })).toBe("第 1, 3 页");
		expect(formatResourceSelectionLabel({ kind: "time_range", startMs: 65_000, endMs: 125_500 })).toBe("01:05–02:05");
		expect(formatResourceSelectionLabel({ kind: "sheet_range", sheet: "Sheet1", range: "B2:B4" })).toBe("Sheet1!B2:B4");
		expect(formatResourceSelectionLabel({ kind: "text_range", offset: 0, length: 120 })).toBe("字符 0–120");
	});
});

describe("resourceFromAttachment", () => {
	test("maps legacy chat attachment to pinned ResourceRef", () => {
		const attachment: Attachment = {
			id: "att_1",
			kind: "file",
			name: "report.pdf",
			mimeType: "application/pdf",
			size: 2048,
		};
		expect(resourceFromAttachment(attachment)).toEqual({
			ref: {
				id: "att_1",
				source: "chat_attachment",
				version: { mode: "pinned", versionId: "att_1" },
				name: "report.pdf",
				mimeType: "application/pdf",
				size: 2048,
			},
			displayName: "report.pdf",
			sourceLabel: "聊天附件",
			versionMode: "pinned",
			legacyOrigin: "attachment",
		});
	});
});

describe("normalizeMessageResources", () => {
	test("preserves exact priority order across explicit ResourceRef, legacy Attachment, and legacy device link", () => {
		const explicit: ResourceRef = {
			id: "rec_1",
			source: "recording",
			version: { mode: "pinned", versionId: "ver_1" },
			selection: { kind: "time_range", startMs: 0, endMs: 90_000 },
			name: "周会录音",
		};
		const attachment: Attachment = {
			id: "att_2",
			kind: "image",
			name: "whiteboard.png",
			mimeType: "image/png",
			size: 1024,
		};
		const body = `参考 [季度表.xlsx](yonder-file:con_mac/${encodeURIComponent("docs/季度表.xlsx")})`;

		const items = normalizeMessageResources({
			resources: [explicit],
			attachments: [attachment],
			body,
		});

		expect(items).toHaveLength(3);
		expect(items[0]).toMatchObject({
			ref: explicit,
			displayName: "周会录音",
			sourceLabel: "录音",
			versionMode: "pinned",
			selectionLabel: "00:00–01:30",
		});
		expect(items[1]).toMatchObject({
			ref: { id: "att_2", source: "chat_attachment" },
			displayName: "whiteboard.png",
			sourceLabel: "聊天附件",
			versionMode: "pinned",
			legacyOrigin: "attachment",
		});
		expect(items[2]).toMatchObject({
			ref: {
				id: "con_mac:docs/季度表.xlsx",
				source: "device_file",
				version: { mode: "latest" },
				name: "季度表.xlsx",
			},
			displayName: "季度表.xlsx",
			sourceLabel: "电脑文件",
			versionMode: "latest",
			legacyOrigin: "device_link",
			unverifiedLegacyReference: true,
		});
	});

	test("deduplicates when explicit ResourceRef and legacy Attachment share chat_attachment id", () => {
		const explicit: ResourceRef = {
			id: "att_shared",
			source: "chat_attachment",
			version: { mode: "pinned", versionId: "ver_9" },
			selection: { kind: "page", pages: [2, 4] },
			name: "合同.pdf",
			mimeType: "application/pdf",
		};
		const attachment: Attachment = {
			id: "att_shared",
			kind: "file",
			name: "合同.pdf",
			mimeType: "application/pdf",
			size: 4096,
		};

		const items = normalizeMessageResources({
			resources: [explicit],
			attachments: [attachment],
		});

		expect(items).toHaveLength(1);
		expect(items[0]).toEqual({
			ref: explicit,
			displayName: "合同.pdf",
			sourceLabel: "聊天附件",
			versionMode: "pinned",
			selectionLabel: "第 2, 4 页",
		});
		expect(items[0]?.legacyOrigin).toBeUndefined();
	});

	test("does not misclassify plain inline text paths as attachments", () => {
		expect(
			normalizeMessageResources({
				body: "请看 C:\\Users\\demo\\report.xlsx 或 /tmp/a.xlsx",
			}),
		).toEqual([]);
	});

	test("flags legacy device links as unverifiedLegacyReference and ignores malformed targets", () => {
		const validTarget = `yonder-file:con_1/${encodeURIComponent("work/notes.md")}`;
		const traversalTarget = `yonder-file:con_1/${encodeURIComponent("../secret.env")}`;
		const items = normalizeMessageResources({
			body: `有效 [](${validTarget})，重复 [notes.md](${validTarget})，越权 [bad](${traversalTarget})`,
		});

		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			ref: { id: "con_1:work/notes.md", source: "device_file", version: { mode: "latest" } },
			displayName: "notes.md",
			sourceLabel: "电脑文件",
			versionMode: "latest",
			legacyOrigin: "device_link",
			unverifiedLegacyReference: true,
		});
	});
});
