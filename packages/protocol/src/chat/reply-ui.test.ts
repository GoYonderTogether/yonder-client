import { expect, test } from "vitest";
import { parseReplyUI, type ReplyUI } from "./reply-ui.ts";

const slider = {
	type: "Slider",
	props: { label: "个数", min: 1, max: 24, step: 1, defaultValue: { $bindState: "/n" } },
};
const fact = { type: "Fact", props: { label: "面粉（克）", value: { $calc: `round(\${/n} * 60)` } } };
const table = {
	type: "Table",
	props: {
		columns: [{ label: "材料" }, { label: "克", align: "end" }],
		rows: [["面粉", fact.props.value]],
		sortable: true,
	},
};
const chart = {
	type: "Chart",
	props: {
		variant: "bar",
		data: [
			{ label: "周一", value: 2 },
			{ label: "周二", value: 3 },
		],
		showAxis: true,
	},
};
function reply(root: unknown, others = {}, state: unknown = { n: 7 }) {
	return { version: 1, spec: { root: "r", elements: { r: root, ...others }, state } };
}

test("a reply can bind a slider and compute facts or table cells without host actions", () => {
	const ui: ReplyUI = {
		version: 1,
		spec: {
			root: "r",
			state: { n: 7 },
			elements: {
				r: { type: "Col", children: ["slider", "fact", "table"] },
				slider,
				fact,
				table,
			},
		},
	};
	expect(parseReplyUI(ui)).toEqual(ui);
	expect(parseReplyUI(reply(chart))).toBeDefined();
	expect(parseReplyUI({ version: 1, spec: { root: "r", elements: { r: chart } } })).toBeDefined();
});

test("rejects unknown fields, actions and resource-bearing content at any level", () => {
	for (const node of [
		{ ...fact, on: { press: { action: "send" } } },
		{ ...fact, watch: {} },
		{ type: "Image", props: { src: "https://example.org" } },
		{ type: "Text", props: { value: "<iframe srcdoc='...'>" } },
		{ type: "Text", props: { value: "https://example.org" } },
		{ ...chart, props: { ...chart.props, data: [{ value: 1, href: "/" }] } },
		{ ...table, props: { ...table.props, rows: [["X", { $action: "send" }]] } },
	])
		expect(parseReplyUI(reply(node))).toBeUndefined();
});

test("restricts state, binding and calculation paths to declared flat numeric keys", () => {
	for (const state of [
		JSON.parse('{"__proto__":2,"n":1}'),
		{ constructor: 1, n: 1 },
		{ prototype: 2, n: 1 },
		{ n: "7" },
		{ n: Infinity },
		{ n: 25 },
	]) {
		expect(parseReplyUI(reply(slider, {}, state))).toBeUndefined();
	}
	for (const value of [
		{ $state: "/n/x" },
		{ $calc: `\${/constructor}` },
		{ $calc: `\${/missing}` },
		{ $calc: "eval(1)" },
		{ $calc: "1", $bindState: "/n" },
	]) {
		expect(parseReplyUI(reply({ type: "Text", props: { value } }))).toBeUndefined();
	}
	expect(parseReplyUI(reply({ ...slider, props: { ...slider.props, step: 0 } }))).toBeUndefined();
	expect(
		parseReplyUI(reply({ ...slider, props: { ...slider.props, defaultValue: { $bindState: "/n/x" } } })),
	).toBeUndefined();
});

test("only one bounded, fully reachable tree is allowed", () => {
	const col = (...children: string[]) => ({ type: "Col", children });
	const cycle: unknown[] = [];
	cycle.push(cycle);
	for (const value of [
		null,
		{ ...reply(fact), version: 2 },
		reply(col("r")),
		reply(col("x")),
		reply(col("x", "x"), { x: fact }),
		reply(fact, { unused: chart }),
		reply(col("a"), { a: col("b"), b: col("c"), c: col("d"), d: fact }),
		reply({ type: "Col", children: cycle }),
		reply({ ...chart, props: { ...chart.props, data: Array(49).fill({ value: 2 }) } }),
		reply({ ...table, props: { ...table.props, rows: [["X"]] } }),
		reply({ ...table, props: { ...table.props, rows: Array(13).fill(["X", 1]) } }),
		reply({ ...chart, props: { ...chart.props, data: Array(48).fill({ value: 2, label: "X".repeat(160) }) } }),
	])
		expect(parseReplyUI(value)).toBeUndefined();
});
