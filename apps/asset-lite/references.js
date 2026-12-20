// The local index may have screened many more records than the assistant saw.
// Never infer review coverage from citations in older, saved responses.
function bySource(evidence = []) {
	const groups = new Map();
	for (const item of evidence) {
		const key = String(item.n ?? "").trim() || Symbol();
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(item);
	}
	return [...groups.values()];
}
function trail({ research }, count) {
	const cited = `引用 ${count} 条`;
	return Number.isSafeInteger(research?.reviewed)
		? `查阅 ${research.reviewed.toLocaleString("zh-CN")} 条 · ${cited}`
		: cited;
}
function direct(item) {
	return !!item.quote && item.excerpt?.includes(item.quote);
}
function markers(text, items, section) {
	const matches = [];
	for (const item of items) {
		if (!direct(item) || (item.section && item.section !== section)) continue;
		let offset = text.indexOf(item.quote);
		while (offset >= 0) {
			const paired =
				(text[offset - 1] === "“" && text[offset + item.quote.length] === "”") ||
				(text[offset - 1] === "「" && text[offset + item.quote.length] === "」");
			matches.push({
				offset: paired ? offset - 1 : offset,
				length: item.quote.length + (paired ? 2 : 0),
				item,
				direct: true,
			});
			offset = text.indexOf(item.quote, offset + item.quote.length);
		}
	}
	for (const match of text.matchAll(/\[\s*(\d+)\s*\]/g)) {
		const item = items.find((entry) => entry.n === Number(match[1]));
		if (item) matches.push({ offset: match.index, length: match[0].length, item });
	}
	return matches.sort((a, b) => a.offset - b.offset || b.length - a.length);
}
export function createReferences({ sheet, node, button, icon, api }) {
	function preview(item) {
		const ids = [...new Set(item.photoIds)].slice(0, 3);
		const details = node("details", "", "photo-previews");
		const label = node("summary", "查看本机照片");
		label.prepend(icon("Image"));
		const strip = node("div", "", "preview-strip");
		const note = node("small");
		note.setAttribute("role", "status");
		details.append(label, strip, note);
		let generation = 0;
		details.ontoggle = async () => {
			const current = ++generation;
			strip.replaceChildren();
			note.textContent = "";
			if (!details.open) return;
			note.textContent = "正在从本机相册读取缩略图…";
			const unavailable = "暂时无法读取缩略图，可以先查看时间线索。";
			try {
				const { images } = await api("previews", { date: item.date, ids });
				if (!details.isConnected || !details.open || current !== generation) return;
				for (const id of ids) {
					const image = images.find((entry) => entry.id === id);
					if (!image?.jpeg) continue;
					const img = node("img");
					img.alt = `${item.date} 的照片缩略图`;
					img.onerror = () => {
						if (current !== generation) return;
						img.remove();
						if (!strip.childElementCount) note.textContent = unavailable;
					};
					img.src = `data:image/jpeg;base64,${image.jpeg}`;
					strip.append(img);
				}
				note.textContent = strip.childElementCount ? "" : unavailable;
			} catch {
				if (current === generation) note.textContent = unavailable;
			}
		};
		return details;
	}

	function fragment(item) {
		const context = node("div", "", "source-fragment");
		if (direct(item)) {
			const position = item.excerpt.indexOf(item.quote);
			context.append(
				item.excerpt.slice(0, position),
				node("mark", item.quote),
				item.excerpt.slice(position + item.quote.length),
			);
		} else {
			context.textContent = item.excerpt;
		}
		return context;
	}

	function source(items, focused, old) {
		const quotes = items.filter(direct);
		const item = quotes[0] || items.find((entry) => entry.excerpt) || items[0];
		const el = node("div", "", "reference-entry");
		const header = node("div", "", "reference-meta");
		const relation = direct(item) ? "直接引用" : "关联资料";
		header.append(
			node("span", relation, direct(item) ? "verbatim" : ""),
			node("span", item.kind),
			node("span", item.date),
		);
		const title = node("div", item.title || item.kind, "reference-title");
		if (old && item.n) title.prepend(node("span", item.n, "source-index"));
		el.append(header, title);
		if (item.moment) el.append(node("div", item.moment, "moment"));
		if (Array.isArray(item.photoIds) && item.photoIds.length) el.append(preview(item));
		if (!item.excerpt) return el;
		if (focused) {
			el.append(fragment(item));
			return el;
		}
		let expanded;
		for (const entry of quotes.length ? quotes : [item]) {
			const info = node("details");
			const label = direct(entry) ? `“${entry.quote}”` : entry.moment ? "查看时间线索" : "查看摘录";
			info.append(node("summary", label));
			info.ontoggle = () => {
				info.querySelector(".source-fragment")?.remove();
				if (!info.open) return;
				if (expanded && expanded !== info) expanded.open = false;
				expanded = info;
				info.append(fragment(entry));
			};
			el.append(info);
		}
		return el;
	}
	function open(record, item) {
		const { research, evidence = [] } = record;
		if (item) {
			const actions = button("查看全部来源", () => open(record));
			actions.prepend(icon("BookOpen"));
			sheet("引用出处", [source([item], true, !research)], actions);
			return;
		}
		const summary = node("div", "", "kind-summary");
		const sources = bySource(evidence);
		const notes = [];
		if (Number.isSafeInteger(research?.scanned))
			notes.push(`本机筛查了 ${research.scanned.toLocaleString("zh-CN")} 条记录`);
		if (sources.length < evidence.length) notes.push(`共 ${evidence.length} 处引用`);
		if (notes.length) summary.append(node("small", notes.join(" · ")));
		const groups = node("div", "", "review-groups");
		for (const [name, n] of Object.entries(research?.byKind || {})) {
			if (Number.isSafeInteger(n) && n > 0) groups.append(node("span", `${name} · ${n}`));
		}
		if (groups.childElementCount) summary.append(groups);
		if (!evidence.length) summary.append(node("div", "这次没有引用具体记录。"));
		sheet(trail(record, sources.length), [summary, ...sources.map((entries) => source(entries, false, !research))]);
	}
	function prose(record, section) {
		const text = record[section];
		const el = node("div", "", "prose");
		let offset = 0;
		for (const mark of markers(text, record.evidence || [], section)) {
			if (mark.offset < offset) continue;
			el.append(text.slice(offset, mark.offset));
			const link = button(
				mark.direct ? text.slice(mark.offset, mark.offset + mark.length) : mark.item.n,
				() => open(record, mark.item),
				mark.direct ? "quotation" : "cite",
			);
			link.setAttribute("aria-label", `查看引用出处 · ${link.textContent}`);
			el.append(link);
			offset = mark.offset + mark.length;
		}
		el.append(text.slice(offset));
		return el;
	}
	function addEvidence(el, record) {
		if (!record.evidence?.length && !record.research) return;
		const count = bySource(record.evidence).length;
		const occurrences = count < record.evidence?.length ? `（${record.evidence.length} 处）` : "";
		const refs = button(trail(record, count) + occurrences, () => open(record), "citation-index");
		refs.prepend(icon("BookOpen"));
		refs.append(icon("ChevronRight"));
		el.append(refs);
	}
	return { prose, addEvidence };
}

export function discoveryPrompts(state) {
	if (!state.total) return ["如何把这台电脑的相册接进来？"];
	const visible = (id) => state.sources.some((s) => s.id === id && s.count > 0);
	const prompts = [];
	if (visible("photos")) prompts.push("相册里有没有我反复回去的地方？");
	if (visible("wechat") || visible("ai") || visible("qq")) prompts.push("我在哪件事上改过主意？");
	if (visible("documents") || visible("notes")) prompts.push("最近的笔记和文稿里，有哪些共同主题？");
	if (visible("recordings")) prompts.push("哪些日子我录音最多？");
	return prompts.length ? prompts : ["哪些年份留下的记录最多？"];
}
