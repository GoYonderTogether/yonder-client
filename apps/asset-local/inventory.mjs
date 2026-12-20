// Every category has exactly one local source. Never serialize the scanner's
// descriptions, paths, device name, row contents, or caller-supplied labels.
const sources = {
	photos: ["相册", { 照片: "photo", 截图: "screenshot", 视频: "video" }],
	documents: ["工作文件", { 工作文件: "doc" }],
	notes: ["笔记", { 笔记: "note" }],
	recordings: ["录音", { 录音: "audio" }],
	wechat: ["微信", { 微信: "wechat" }],
	ai: ["AI 对话", { "AI 对话": "ai" }],
	qq: ["QQ", {}],
};

export function buildInventory(state, scannedAt) {
	if (typeof scannedAt !== "string" || !Number.isFinite(Date.parse(scannedAt)))
		throw new TypeError("Invalid scan time");
	const result = {
		months: [],
		undated: [],
		photoMonths: [],
		calendarMonths: [],
		scannedAt: new Date(scannedAt).toISOString(),
		partial: [],
		unavailable: [],
	};
	for (const [id, [label, types]] of Object.entries(sources)) {
		if (!Array.isArray(state.selected) || !state.selected.includes(id)) continue;
		const grants = state.sources.filter((row) => row.id === id);
		const grant = grants[0];
		if (grants.length !== 1 || !["ready", "partial"].includes(grant.status)) {
			result.unavailable.push(label);
			continue;
		}
		const groups = state.months.filter((row) => Object.hasOwn(types, row.kind));
		const seen = new Set();
		let total = 0;
		for (const { month, kind, count } of groups) {
			const key = month + kind;
			if (
				typeof month !== "string" ||
				!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
				!Number.isSafeInteger(count) ||
				count < 1 ||
				seen.has(key)
			)
				throw new TypeError("Invalid month");
			seen.add(key);
			total += count;
		}
		if (total !== grant.count || !Number.isSafeInteger(total)) throw new TypeError("Inconsistent source count");
		if (grant.status === "partial") result.partial.push(label);
		for (const { month, kind, count } of groups)
			result.months.push({ month, kind: types[kind], count, deviceId: null });
	}
	result.months.sort((a, b) => a.month.localeCompare(b.month));
	return result;
}
