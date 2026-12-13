import { TASK_ICONS, taskIconFor } from "@yonder/protocol";
import { expect, test } from "vitest";

test("explicit task hints are limited to documented, unique library IDs", () => {
	expect(new Set(TASK_ICONS.map(({ id }) => id)).size).toBe(TASK_ICONS.length);
	for (const { id, note } of TASK_ICONS) {
		expect(note.trim()).not.toBe("");
		expect(taskIconFor("旅行", id)).toBe(id);
	}
	for (const bad of ["__proto__", "https://example.com", "wechat", { id: "idea" }, null])
		expect(taskIconFor("整理会议纪要", bad)).toBe("recording");
});

test("older titles use local hints with whole English words and a neutral fallback", () => {
	expect(taskIconFor("Trip to Kyoto")).toBe("travel");
	expect(taskIconFor("杭州咖啡地图")).toBe("coffee");
	expect(taskIconFor("Review INSPIRED cafeine decode tripsheet")).toBe("checklist");
	expect(taskIconFor("")).toBe("checklist");
});
