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
	expect(aiRequest).toContain("/my-assets");
	expect(aiRequest).not.toMatch(/\/download|下载|(?:打开|启动|跳转到)\s*(?:Yonder\s*)?(?:正式版|桌面版|客户端)/i);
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
	expect(screen.getByLabelText("切换年份")).toHaveValue("2026");
	expect(screen.getByRole("button", { name: "已收录 13 条" })).toBeVisible();
	const fractions = [...document.querySelectorAll("circle[data-source]")].map((c) =>
		Number(c.getAttribute("stroke-dasharray")?.split(" ")[0]),
	);
	expect(fractions[0]).toBeCloseTo(700 / 13);
	expect(fractions.reduce((sum, f) => sum + f, 0)).toBeCloseTo(100);
	fireEvent.click(screen.getByRole("button", { name: "2026-01 · 相册索引" }));
	expect(screen.getByText(/相册索引 · 相册月记 · 日历索引/)).toBeVisible();
	fireEvent.change(screen.getByLabelText("切换年份"), { target: { value: "1985" } });
	expect(screen.getByRole("button", { name: "1985-10 · 工作文件 1 份" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: "筛选消息" }));
	expect(screen.queryByText("1985 年")).toBeNull();
	expect(screen.queryByText(/无日期/)).toBeNull();
	expect(screen.getByRole("button", { name: "2026-02 · 消息 7 条" })).toBeEnabled();
	expect(screen.queryByRole("button", { name: "筛选工作文件" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "全部来源" }));
	expect(screen.getByRole("button", { name: "筛选工作文件" })).toBeVisible();
});

test("index-only months do not draw a ring; undated records have no invented year", () => {
	const data = {
		months: [],
		undated: [],
		photoMonths: [{ month: "2024-01", source: true, note: true }],
		calendarMonths: ["2024-01", "2024-02"],
	};
	const view = render(<Heatmap stats={summarize(data)} year={2026} />);
	expect(screen.queryByText("已收录")).toBeNull();
	expect(screen.getByText("索引与月记覆盖").parentElement).toHaveTextContent("2 个月");
	expect(screen.getByRole("button", { name: "2024-01 · 日历索引" })).toBeEnabled();
	view.rerender(
		<Heatmap
			stats={summarize({
				months: [],
				undated: [{ kind: "note", deviceId: null, count: 5 }],
				calendarMonths: [],
				photoMonths: [],
			})}
			year={2026}
		/>,
	);
	expect(screen.getByText("笔记")).toHaveTextContent("笔记5篇");
	expect(screen.getByText(/5 条无日期/)).toBeVisible();
	expect(view.container.querySelectorAll(".asset-cell")).toHaveLength(0);
});

test("filtering a month removes unrelated counts and indexes from the drilldown", () => {
	const month = "2023-07";
	const stats = summarize({
		months: [
			{ kind: "audio", month, deviceId: null, count: 3 },
			{ kind: "photo", month, deviceId: null, count: 4 },
		],
		undated: [],
		photoMonths: [{ month, source: true, note: false }],
		calendarMonths: [],
	});
	render(<Heatmap stats={stats} year={2026} />);
	fireEvent.click(screen.getByRole("button", { name: "筛选录音" }));
	fireEvent.click(screen.getByRole("button", { name: "2023-07 · 录音 3 段" }));
	expect(screen.getByText("2023-07 录音 3 段")).toBeVisible();
	expect(screen.getByRole("button", { name: "已收录 7 条" })).toBeVisible();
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

test("inventory uses an independent total and opens details for the ring and index rows", () => {
	const stats = summarize({
		months: [
			{ month: "1985-04", kind: "ai", count: 4, deviceId: null },
			{ month: "2026-04", kind: "wechat", count: 120000, deviceId: null },
		],
		undated: [],
		calendarMonths: ["1985-04"],
		photoMonths: [],
	});
	const view = render(<Heatmap stats={stats} year={2026} inventory />);
	const total = screen.getByRole("button", { name: `已盘点 ${(120004).toLocaleString()} 条` });
	fireEvent.click(total);
	expect(screen.getByText(/分别计数/)).toBeVisible();
	fireEvent.click(total);
	expect(screen.getByRole("button", { name: "统计说明" })).toHaveAttribute("aria-expanded", "false");
	const sector = view.container.querySelector("circle[data-source=ai]");
	if (!sector) throw Error("missing sector");
	fireEvent.click(sector);
	expect(screen.getByRole("button", { name: "筛选AI 对话" })).toHaveAttribute("aria-pressed", "true");
	expect(screen.getByRole("button", { name: "1985-04 · AI 对话 4 条" })).toBeEnabled();
	fireEvent.click(screen.getByRole("button", { name: "全部来源" }));
	fireEvent.click(screen.getByRole("button", { name: "筛选日历索引" }));
	expect(screen.getByRole("button", { name: "1985-04 · 日历索引" })).toBeEnabled();
	expect(screen.queryByRole("button", { name: "筛选微信" })).toBeNull();
});
