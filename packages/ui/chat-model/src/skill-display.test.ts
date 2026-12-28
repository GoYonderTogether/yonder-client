import type { SkillSummary } from "@yonder/protocol";
import { expect, test } from "vitest";
import { skillDisplay } from "./skill-display.ts";

const skill: SkillSummary = {
	id: "notes",
	name: "meeting-notes",
	displayNameZh: "会议记录",
	description: "List next steps. 整理会议待办；核对时间。",
	source: "user",
	enabled: true,
	revision: "r1",
	canEdit: true,
	files: ["SKILL.md"],
	updatedAt: "2026-11-15T00:00:00Z",
};

test("imported descriptions stay intact across languages", () => {
	expect(skillDisplay(skill, "zh-CN")).toEqual({ name: "会议记录", description: skill.description });
	expect(skillDisplay(skill, "en")).toEqual({ name: "meeting-notes", description: skill.description });
});

test("platform skills use their localized display copy", () => {
	const display = {
		zh: { name: "会议纪要", description: "提取下一步。" },
		en: { name: "Notes", description: "Read notes." },
	};
	const platform = { ...skill, source: "platform" as const, display };
	expect(skillDisplay(platform, "zh-CN")).toEqual(display.zh);
	expect(skillDisplay(platform, "en")).toEqual(display.en);
});
