// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { boundSkillIds } from "../../app/completion/bindings.ts";
import { aiRequest, pairCode } from "./access.tsx";
import { Heatmap, summarize } from "./coverage.tsx";
import { discoveryDraft, discoveryQuestions } from "./discovery.ts";

test("pairing accepts this service's private fragment, while AI setup has no credential", () => {
	const origin = "https://example.test";
	const code = "x".repeat(43);
	for (const path of ["/my-assets", "/beta/my-assets"])
		expect(pairCode(`${origin}${path}#pair=${code}`, origin)).toBe(code);
	expect(pairCode(code, origin)).toBe(code);
	for (const url of [
		`https://other.test/my-assets#pair=${code}`,
		`${origin}/my-assets?pair=${code}`,
		`${origin}/sign-in#pair=${code}`,
		"not a link",
	])
		expect(pairCode(url, origin)).toBeUndefined();
	expect(aiRequest).not.toMatch(/#pair=|[?&]code=|Bearer/);
	expect(aiRequest).toContain("/download");
});
const skill = { id: "official", name: "personal-discovery", source: "platform" as const, enabled: true };
test("discovery is a bound platform skill in the main Bot composer, never a name-only shortcut", () => {
	const phrase = "回顾今年";
	const draft = discoveryDraft(undefined, phrase, [{ ...skill, id: "other", source: "user" }, skill]);
	expect(draft?.text).toBe("/personal-discovery 回顾今年");
	const localized = discoveryDraft(undefined, phrase, [{ ...skill, displayNameZh: "个人经历与资料查找" }]);
	expect(localized?.text).toBe("/个人经历与资料查找 回顾今年");
	expect(boundSkillIds(localized?.text ?? "", localized?.bindings ?? [])).toEqual(["official"]);
	expect(boundSkillIds("/别的名字 回顾今年", localized?.bindings ?? [])).toEqual([]);
	expect(boundSkillIds(draft?.text ?? "", draft?.bindings ?? [])).toEqual(["official"]);
	expect(boundSkillIds(phrase, draft?.bindings ?? [])).toEqual([]);
	expect(discoveryDraft(undefined, phrase, [{ ...skill, enabled: false }])?.text).toBe(phrase);
	for (const existing of [{ text: "我的草稿" }, { files: [{}] }, { quote: {} }, { unsentVoice: {} }]) {
		const current = { text: "", files: [], revision: 1, ...existing };
		expect(discoveryDraft(current, phrase, [skill])).toBe(current);
	}
});
test("monthly indexes never inflate counts or device coverage, undated records stay outside the heatmap", () => {
	const stats = summarize({
		months: [
			{ month: "1985-10", kind: "doc", count: 1, deviceId: null },
			{ month: "2026-02", kind: "chat", count: 7, deviceId: "a" },
			{ month: "2026-03", kind: "doc", count: 2, deviceId: "a" },
		],
		undated: [{ kind: "note", count: 3, deviceId: "b" }],
		photoMonths: [{ month: "2026-01", note: true, source: true }],
		calendarMonths: ["2026-01"],
	});
	expect(stats.total).toBe(13);
	expect(stats.undated).toBe(3);
	expect(stats.devices.get("a")?.years.size).toBe(1);
	expect(stats.devices.get("b")?.years.size).toBe(0);
	render(<Heatmap stats={stats} year={2026} />);
	expect(screen.queryByText("1985")).toBeNull();
	expect(screen.getByText("已收录 13 条")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: /2026-01/ }));
	expect(screen.getByText(/相册索引 · 相册月记 · 日历索引/)).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "显示全部年份" }));
	expect(screen.getByText("1985")).toBeVisible();
	fireEvent.change(screen.getByLabelText("按来源查看"), { target: { value: "doc" } });
	expect(screen.getByRole("button", { name: /2026-02/ })).toBeDisabled();
	expect(screen.getByRole("button", { name: /2026-03/ })).toBeEnabled();
});

test("a single chat remains visible but is not a reason to ask for discoveries", () => {
	const chat = { month: "2026-12", kind: "chat" as const, count: 1, deviceId: null };
	const data = { months: [chat], undated: [], photoMonths: [], calendarMonths: [] };
	const stats = summarize(data);
	expect(stats.total).toBe(1);
	expect(discoveryQuestions(stats, false, false, 2026)).toEqual([]);
	expect(discoveryQuestions(stats, true, false, 2026)).toHaveLength(2);
	expect(discoveryQuestions(summarize({ ...data, calendarMonths: ["2026-12"] }), false, false, 2026)).toHaveLength(2);
	const photos = summarize({ ...data, photoMonths: [{ month: "2026-12", source: true, note: false }] });
	expect(discoveryQuestions(photos, false, true, 2026)[0]?.phrase).toContain("原图");
	const document = { ...chat, kind: "doc" as const };
	const same = summarize({ ...data, months: [chat, document] });
	const questions = discoveryQuestions(same, false, false, 2026);
	expect(questions[0]?.phrase).toContain("原件");
	expect(questions.map((q) => q.phrase).join("")).not.toMatch(/改变|改过|几个月|前后/);
	const across = summarize({ ...data, months: [chat, { ...document, month: "2026-10" }] });
	expect(discoveryQuestions(across, false, true, 2026).map((q) => q.icon)).toEqual(["year", "photo", "next"]);
});
