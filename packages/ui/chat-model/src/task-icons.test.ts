import { TASK_ICONS, taskIconFor } from "@yonder/protocol";
import { expect, test } from "vitest";

test("explicit task hints are limited to documented, unique library IDs", () => {
	expect(new Set(TASK_ICONS.map(({ id }) => id)).size).toBe(TASK_ICONS.length);
	for (const { id, note } of TASK_ICONS) {
		expect(note.trim()).not.toBe("");
		expect(taskIconFor(note)).toBe(id);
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

test.each([
	["shopping", "超市购物清单", "grocery list"],
	["food", "周末食谱", "dinner recipes"],
	["fitness", "健身计划", "gym workouts"],
	["health", "提醒体检", "health checkup"],
	["study", "期末复习", "exam schedule"],
	["book", "本月书单", "reading list"],
	["music", "通勤歌单", "music playlist"],
	["movie", "今晚看电影", "movie night"],
	["weather", "旅行天气", "trip weather"],
	["home", "客厅装修", "home renovation"],
	["transport", "地铁通勤", "bus schedule"],
	["package", "提醒取快递", "track a package"],
	["game", "桌游之夜", "board games"],
	["pet", "给宠物买猫粮", "dog supplies"],
	["plant", "阳台绿植浇花", "water the plants"],
	["gift", "挑生日礼物", "birthday gifts"],
	["cleaning", "周末打扫", "cleaning day"],
	["sleep", "调整作息", "sleep schedule"],
])("matches %s tasks in both languages", (id, zh, en) => {
	expect(taskIconFor(zh)).toBe(id);
	expect(taskIconFor(en)).toBe(id);
});
