import { expect, test } from "vitest";
import { conversationDisplayTitle } from "./conversation-display-title.ts";

test("group display names prefer the viewer's remark and fall back to the canonical title", () => {
	const group = { kind: "group", title: "项目群" } as const;
	expect(conversationDisplayTitle({ ...group, groupRemark: "每周同步" })).toBe("每周同步");
	expect(conversationDisplayTitle({ ...group, groupRemark: null })).toBe("项目群");
	expect(conversationDisplayTitle(group)).toBe("项目群");
	expect(conversationDisplayTitle({ ...group, kind: "direct", groupRemark: "不应用" })).toBe("项目群");
});
