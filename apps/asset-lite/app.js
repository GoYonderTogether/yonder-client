// This entry point is served by the signed-in local companion, never a file picker.
const $ = (id) => document.getElementById(id);
const node = (tag, text = "", cls = "") => {
	const el = document.createElement(tag);
	if (cls) el.className = cls;
	el.textContent = text;
	return el;
};
const glyphs = {
	photos: "Image",
	documents: "FileText",
	notes: "NotebookPen",
	ai: "MessagesSquare",
	recordings: "Mic",
	wechat: "MessageCircle",
	qq: "MessageCircle",
	照片: "Image",
	截图: "Camera",
	视频: "Video",
	录音: "Mic",
	微信: "MessageCircle",
	工作文件: "FileText",
	笔记: "NotebookPen",
	"AI 对话": "MessagesSquare",
};
function icon(name) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("aria-hidden", "true");
	const use = document.createElementNS(svg.namespaceURI, "use");
	use.setAttribute("href", `./icons.svg#${glyphs[name] || name}`);
	svg.append(use);
	return svg;
}
function button(text, onclick, cls = "") {
	const el = node("button", text, cls);
	el.type = "button";
	el.onclick = onclick;
	return el;
}
function notice(id, message = "") {
	$(id).textContent = message;
	$(id).hidden = !message;
}
const now = new Date().getFullYear();
for (let i = now - 10; i <= now; i++) $("ruler").append(node("span", i));
const count = (value) => Number(value || 0).toLocaleString("zh-CN");
const active = () => ["scanning", "generating"].includes(state?.phase);
const privatePage = "~/.local/share/yonder-private/asset-lab/start.html";
const localOnly = () => state?.modelConfigured === false;
const localNotice = "尚未连接 AI 服务，可以先在本机整理资料。";
const scopeText = "生成复盘或发言时，会向配置的 AI 服务发送问题和相关的授权资料摘录。";
// Tell sibling windows to fetch fresh data after a change. No personal content is broadcast.
const updates = typeof BroadcastChannel === "function" ? new BroadcastChannel("asset-refresh") : null;
updates?.addEventListener("message", () => {
	if (token && !pendingChat) refresh();
});
const credential = "asset-local-session";
let token = sessionStorage.getItem(credential);
let state,
	revision = 0,
	lastDetails = 0,
	pendingChat = "",
	timer;
async function api(path, body) {
	const headers = {};
	if (token) headers.Authorization = `Bearer ${token}`;
	if (body) headers["Content-Type"] = "application/json";
	const res = await fetch(`/api/${path}`, {
		method: body ? "POST" : "GET",
		headers,
		body: body && JSON.stringify(body),
		cache: "no-store",
		credentials: "omit",
		redirect: "error",
	});
	const info = await res.json();
	if (res.status === 401 && path !== "pair") {
		sessionStorage.removeItem(credential);
		location.replace(location.pathname);
		throw Error("授权已过期，请重新连接。");
	}
	if (!res.ok) throw Error(info.error || "本机服务暂时无法完成请求。");
	if (body && !path.startsWith("pair")) updates?.postMessage(null);
	return info;
}

function sheet(title, visible, ...buttons) {
	$("dialog-title").textContent = title;
	$("body").replaceChildren(...visible);
	$("actions").replaceChildren(...buttons);
	notice("issue");
	if (!$("sheet").open) $("sheet").showModal();
}
const dismiss = () => $("sheet").close();
$("sheet").onclose = () => {
	$("body").replaceChildren();
	$("actions").replaceChildren();
};
for (const control of document.querySelectorAll("[data-close]"))
	control.onclick = () => control.closest("dialog").close();

function connect() {
	if (!state) {
		const input = node("textarea");
		input.setAttribute("aria-label", "本机一次性链接");
		input.placeholder = "粘贴本机一次性链接";
		input.rows = 2;
		input.spellcheck = false;
		input.autocomplete = "off";
		const pair = button(
			"配对",
			async () => {
				try {
					const url = new URL(input.value.trim());
					const code = new URLSearchParams(url.hash.slice(1)).get("pair");
					if (url.origin !== location.origin || !code) throw Error("invalid");
					pair.disabled = true;
					await pairDevice(code);
					dismiss();
					await refresh();
				} catch {
					notice("issue", "链接无效或已过期，请重新获取。");
					pair.disabled = false;
				}
			},
			"primary",
		);
		return sheet(
			"连接本机 Yonder",
			[
				node("p", "在这台 Mac 上打开 Yonder 个人数字资产，或打开专属启动页。"),
				node("code", privatePage),
				node("p", "也可以在已连接的窗口点击「轻量版」，获取一次性链接。"),
				input,
			],
			button("取消", dismiss),
			pair,
		);
	}
	if (active()) return;
	const options = state.sources.map((source) => {
		const label = node("label"),
			input = node("input"),
			name = node("span", source.label);
		input.type = "checkbox";
		input.value = source.id;
		input.checked = state.selected.includes(source.id);
		const note =
			source.note ||
			{
				photos: "照片、视频与截图，以系统授权为准",
				documents: "桌面、文稿和 WorkBuddy 的文件信息",
				notes: "只记录文件信息，不读取正文",
				ai: "只摘录自己写过的内容",
				recordings: "只记录文件信息，不听取声音",
				wechat: "只摘录自己发送的文字",
				qq: "需要本人消息归档，未接入会跳过",
			}[source.id];
		if (note) name.append(node("small", note));
		label.append(input, icon(source.id), name);
		return label;
	});
	const start = button(
		state.selected.length ? "重新盘点" : "开始盘点",
		() => {
			const sources = options.filter((o) => o.firstChild.checked).map((o) => o.firstChild.value);
			if (!sources.length) return notice("issue", "请先勾选至少一个来源。");
			mutate("scan", { sources });
		},
		"primary",
	);
	sheet(
		"这次从哪里开始？",
		[
			node("p", "选择要整理的来源，原件不会被改动。"),
			...options,
			node(
				"small",
				state.selected.length
					? "重新盘点将替换本地索引、复盘和问答。不会删除原件。"
					: localOnly()
						? "目前只做本机盘点，资料留在这台电脑。"
						: "仅在本机整理。复盘和问答时才调用 AI。",
			),
		],
		button("取消", dismiss),
		start,
	);
}
$("connect").onclick = $("manage").onclick = $("adjust").onclick = connect;
$("copy").onclick = async () => {
	const text =
		"请检查这台电脑上是否有 Yonder 个人数字资产本机服务。如有，请帮我打开专属启动页 " +
		privatePage +
		"，让我自己在页面授权相册等来源。不要读取或转发页面内容、配对码或凭据，不要代为授权或上传资料。如果没有本机服务，请告知我，停止操作。";
	try {
		await navigator.clipboard.writeText(text);
		notice("hint", "指令已复制，粘贴给能操作这台电脑的 AI 助手即可。");
	} catch {
		$("manual").value = text;
		$("manual").hidden = false;
		$("manual").select();
		notice("hint", "浏览器未允许复制，请手动复制下方指令。");
	}
};
$("app").onclick = () => {
	const buttons = [button("关闭", dismiss)];
	if (state)
		buttons.push(
			button(
				"连接另一个窗口",
				async (e) => {
					e.target.disabled = true;
					try {
						const { code } = await api("pair/create", {});
						if (!$("sheet").open || !e.target.isConnected) return;
						const link = node("textarea");
						link.id = "link";
						link.readOnly = true;
						link.rows = 4;
						link.setAttribute("aria-label", "一次性链接");
						link.value = `${location.origin}/#pair=${encodeURIComponent(code)}`;
						sheet(
							"一次性链接",
							[
								node(
									"p",
									"仅限这台电脑的可信浏览器，5 分钟内有效。打开后可访问已授权的资料和对话。不要发给他人或粘贴到 AI。",
								),
								link,
							],
							button("关闭", dismiss),
							button("选中链接", () => link.select(), "primary"),
						);
					} catch (error) {
						notice("issue", error.message);
						e.target.disabled = false;
					}
				},
				"primary",
			),
		);
	sheet(
		"Yonder 轻量版",
		[
			node("p", "无需其他 AI 助手。直接在这个页面使用 Yonder，或从浏览器菜单将页面添加到程序坞。"),
			node("p", "当前服务仅在本机运行。新窗口需要重新配对。"),
		],
		...buttons,
	);
};
$("clear").onclick = () =>
	sheet(
		"清除本次盘点？",
		[node("p", "停止正在进行的任务，清除本机索引、复盘和对话。保留原始资料，系统授权不变。")],
		button("取消", dismiss),
		button("确认清除", () => mutate("clear"), "danger"),
	);
$("generate").onclick = () =>
	sheet(
		"生成我的复盘",
		[node("p", scopeText), node("p", "根据现有资料生成年度回顾、故事和明日建议，不会自动启动任务。")],
		button("取消", dismiss),
		button("继续生成", () => mutate("report"), "primary"),
	);

function evidence(items) {
	const list = node("ul", "", "evidence");
	for (const item of items || []) {
		const row = node("li");
		row.append(
			node("div", (item.n ? `[${item.n}] ` : "") + (item.title || item.kind)),
			node("small", [item.kind, item.date].filter(Boolean).join(" · ")),
		);
		if (state?.authorized && item.excerpt) {
			const snippet = node("details");
			const excerpt = node("p");
			snippet.append(node("summary", "查看本人片段"), excerpt);
			snippet.ontoggle = () => {
				excerpt.textContent = snippet.open ? item.excerpt : "";
			};
			row.firstChild.append(snippet);
		}
		list.append(row);
	}
	return list;
}
// Keep the original index for older reports. New reports expose a single list below the story.
function prose(text, items) {
	const el = node("div", "", "prose");
	for (const segment of text.split(/(\[\s*\d+\s*\])/g)) {
		const ref = segment.match(/^\[\s*(\d+)\s*\]$/);
		const cited = ref && items?.find((item) => item.n === Number(ref[1]));
		if (!cited) {
			el.append(segment);
			continue;
		}
		const link = button(ref[1], () => sheet("查看来源", [evidence([cited])]), "cite");
		link.setAttribute("aria-label", `查看来源 ${ref[1]}`);
		el.append(link);
	}
	return el;
}
function addEvidence(el, items) {
	if (!items?.length) return;
	const details = node("details");
	details.className = "refs";
	const toggle = node("summary", `${items.length} 条来源`);
	toggle.prepend(icon("BookOpen"));
	details.append(toggle, evidence(items));
	el.append(details);
}
const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
let allYears = false;
$("switchPeriod").onclick = () => {
	allYears = !allYears;
	heat(state.months);
};
function heat(months) {
	const valid = months.filter((row) => /^\d{4}-(0[1-9]|1[012])$/.test(row.month) && row.count > 0);
	const covered = Array.from(new Set(valid.map((row) => row.month.slice(0, 4)))).sort();
	const earliest = now - 9;
	let earlier = 0,
		later = 0;
	for (const item of valid) {
		const year = Number(item.month.slice(0, 4));
		if (year < earliest) earlier += item.count;
		if (year > now) later += item.count;
	}
	const clipped = earlier + later > 0;
	if (!clipped) allYears = false;
	$("switchPeriod").hidden = $("outside").hidden = !clipped;
	$("outside").textContent = `${[
		earlier && `${earliest} 年前有 ${count(earlier)} 条`,
		later && `${now} 年后有 ${count(later)} 条`,
	]
		.filter(Boolean)
		.join("，")}。资料日期可能是文件修改时间，未必对应本人经历。`;
	$("switchPeriod").textContent = allYears ? "回到近十年" : "查看全部年份";
	const years = clipped && !allYears ? Array.from({ length: 10 }, (_, i) => String(earliest + i)) : covered;
	const grid = $("heat");
	grid.replaceChildren();
	$("detail").hidden = true;
	lastDetails++;
	$("years").textContent = years.length
		? years.length === 1
			? years[0]
			: `${years[0]} — ${years.at(-1)}`
		: "等待时间记录";
	if (!years.length) {
		notice("coverage", "目前没有可展示的月份");
		return null;
	}
	const kinds = new Map();
	for (const { kind, month, count } of valid) {
		if (!kinds.has(kind)) kinds.set(kind, new Map());
		kinds.get(kind).set(month, count);
	}
	const line = (title) => {
		const row = node("div", "", "heatline");
		row.style.gridTemplateColumns = `var(--rail) repeat(${years.length},minmax(88px,1fr))`;
		row.append(node("span", title, "label"));
		grid.append(row);
		return row;
	};
	function show(year, kind, month, focus) {
		for (const item of grid.querySelectorAll("[aria-pressed]")) item.removeAttribute("aria-pressed");
		focus?.setAttribute("aria-pressed", "true");
		const choices = valid
			.filter((r) => r.month.startsWith(year) && (!kind || r.kind === kind))
			.sort((a, b) => a.month.localeCompare(b.month));
		const detail = $("detail");
		detail.hidden = false;
		const header = node("div", "", "bar");
		header.append(
			node("b", `${year} 年 · ${kind || "全部资料"} · ${count(choices.reduce((s, r) => s + r.count, 0))} 条`),
			button(
				"收起",
				() => {
					detail.hidden = true;
					lastDetails++;
					focus?.removeAttribute("aria-pressed");
				},
				"plain",
			),
		);
		const nav = node("div", "", "row"),
			results = node("div");
		async function read(row, offset = 0) {
			const request = ++lastDetails;
			const desc = `${Number(row.month.slice(5))} 月 · ${row.kind}`;
			results.replaceChildren(node("small", "正在读取…"));
			try {
				const { items } = await api(
					`items?${new URLSearchParams({ month: row.month, kind: row.kind, offset: String(offset) })}`,
				);
				if (request !== lastDetails) return;
				const paging = node("div", "", "row");
				paging.append(node("b", `${desc} · ${offset + 1}–${offset + items.length} / ${count(row.count)} 条`));
				if (offset) paging.append(button("上一页", () => read(row, Math.max(0, offset - 100))));
				if (items.length && offset + items.length < row.count)
					paging.append(button("下一页", () => read(row, offset + items.length)));
				results.replaceChildren(paging, evidence(items));
			} catch (error) {
				if (request === lastDetails) results.replaceChildren(node("p", error.message));
			}
		}
		for (const row of choices)
			nav.append(button(`${Number(row.month.slice(5))} 月 · ${row.kind} ${count(row.count)}`, () => read(row)));
		detail.replaceChildren(header, nav, results);
		read(choices.find((r) => r.month === month) || choices[0]);
	}
	const labels = line("");
	for (const year of years) {
		const label = button(year, (e) => show(year, null, null, e.currentTarget), "stamp");
		label.disabled = !covered.includes(year);
		labels.append(label);
	}
	for (const [kind, values] of kinds) {
		const row = line(kind);
		row.firstChild.prepend(icon(glyphs[kind] || "Layers"));
		const peak = Math.max(...values.values());
		for (const year of years) {
			const yearNode = node("div", "", "year");
			for (let m = 1; m <= 12; m++) {
				const month = ym(year, m),
					n = values.get(month) || 0;
				const cls = n ? Math.max(1, Math.round((5 * Math.log1p(n)) / Math.log1p(peak))) : 0;
				const cell = button("", (e) => show(year, kind, month, e.currentTarget), `l${cls}`);
				cell.disabled = !n;
				cell.style.setProperty("--level", n ? Math.max(0.15, Math.log1p(n) / Math.log1p(peak)) : 0);
				cell.title = `${month} ${kind} ${count(n)} 条`;
				cell.setAttribute("aria-label", cell.title);
				yearNode.append(cell);
			}
			row.append(yearNode);
		}
	}
	notice("coverage", "点击年份或月份查看记录。");
	grid.scrollLeft = allYears ? 0 : grid.scrollWidth;
	return { years: covered, kinds };
}
const statuses = {
	ready: "已完成",
	partial: "部分可见",
	unavailable: "不可用",
	denied: "未获授权",
	error: "未完成",
	idle: "未连接",
	scanning: "盘点中",
};
function report() {
	const { phase, progress, selected, total, months, device, bytes, sources, report } = state;
	const fresh = !selected.length;
	$("hero").hidden = !fresh;
	document.body.classList.toggle("connected", !fresh);
	for (const id of ["report", "summary", "manage", "review"]) $(id).hidden = fresh;
	$("adjust").disabled = $("manage").disabled = active();
	$("generate").hidden = localOnly();
	$("generate").disabled = localOnly() || active() || !total;
	for (const btn of document.querySelectorAll("[data-chat]"))
		btn.querySelector("span").textContent = localOnly() ? "对话记录" : "问 Yonder";
	$("intro").querySelector("[data-chat]").hidden = localOnly();
	$("generate").textContent = phase === "generating" ? "正在生成…" : report ? "重新生成" : "生成我的复盘";

	$("disclosure").replaceChildren();
	notice("status", active() ? progress : "");
	const chart = heat(months);
	$("devices").replaceChildren();
	const header = node("div", "", "row");
	header.append(icon("Monitor"), node("b", device), node("span", "", "spacer"));
	if (chart) {
		header.append(node("small", `${chart.years.length} 个年份`));
	}
	$("devices").append(header);

	$("scopes").replaceChildren();
	for (const source of sources.filter((s) => selected.includes(s.id))) {
		const item = node("details");
		const line = node("summary");
		line.append(
			icon(source.id),
			node("span", source.label),
			node("span", "", "spacer"),
			node("small", source.status === "ready" ? `${count(source.count)} 条` : statuses[source.status]),
		);
		item.append(line, node("p", source.note || statuses[source.status]));
		$("scopes").append(item);
	}
	if (state.devices?.length) {
		const list = node("details");
		list.append(
			node("summary", `账号设备 · ${state.devices.length} 台 · 查看连接状态`),
			node("small", "服务启动时的账号设备快照。在线不代表已授权，本次仅盘点上方的本机来源。"),
		);
		for (const item of state.devices) {
			const status =
				{ online: "在线", offline: "离线", connected: "已连接", disconnected: "已断开" }[item.status] || item.status;
			list.append(node("div", `${item.platform} · ${status}`));
		}
		$("scopes").append(list);
	}
	const stats = $("stats");
	stats.replaceChildren();
	function stat(label, n) {
		const block = node("div");
		block.append(icon(glyphs[label] || "Layers"), node("span", label), node("b", count(n)));
		stats.append(block);
	}
	$("totals").textContent = `共 ${count(total)} 条记录`;
	if (chart)
		for (const [kind, map] of chart.kinds)
			stat(
				kind,
				[...map.values()].reduce((a, b) => a + b, 0),
			);
	const amount = bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${count(Math.round(bytes / 1000))} KB`;
	$("note").textContent =
		`${bytes ? `已知文件大小合计 ${amount}。` : ""}只统计已接入来源，日期可能是文件的修改时间。盘点不会备份原件。`;
	const usage = state.usage;
	if (Number.isFinite(usage?.estimateCny)) {
		const note = node("details");
		note.append(
			node("summary", `本次试用累计调用 ${usage.calls} 次`),
			node(
				"small",
				`输入 ${count(usage.input)}，输出 ${count(usage.output)} tokens。按 Flash 估算约 ¥${usage.estimateCny.toFixed(4)}，仅供参考。`,
			),
		);
		$("disclosure").append(note);
	}

	const output = $("outlook"),
		next = $("next");
	output.replaceChildren();
	next.replaceChildren();
	next.hidden = !report?.tomorrow && !report?.tasks?.length;
	$("generate").classList.toggle("primary", !report);
	$("annual").textContent = report || (!localOnly() && total) ? "2026 年度回顾" : "我的数字资产";
	if (!report) {
		if (localOnly())
			output.append(
				node(
					"p",
					total
						? `已整理 ${count(total)} 条记录。选择时间轴上的月份，就能看看当时留下了什么。`
						: "这次还没找到记录，可以换一个来源试试。",
				),
			);
		else
			output.append(
				node(
					"p",
					active()
						? ""
						: total
							? "从已有的记录里，看看这一年有哪些值得记住的事。"
							: "暂时没有记录。可以换一个来源试试。",
				),
			);
		return;
	}
	output.append(prose(report.year, report.evidence));
	if (report.story) output.append(prose(report.story, report.evidence));
	addEvidence(output, report.evidence);
	if (!next.hidden) next.append(node("h2", "明天"));
	if (report.tomorrow) next.append(prose(report.tomorrow, report.evidence));
	if (report.tasks.length) {
		const list = node("div", "", "tasks");
		const inputs = report.tasks.map((task, i) => {
			const label = node("label"),
				input = node("input");
			input.type = "checkbox";
			input.checked = state.follow?.includes(i) ?? false;
			label.append(input, node("span", task));
			list.append(label);
			return input;
		});
		const save = button("保存跟进事项", async () => {
			save.disabled = true;
			result.textContent = "";
			const tasks = inputs.flatMap((el, i) => (el.checked ? [i] : []));
			try {
				await api("follow", { tasks });
				state.follow = tasks;
				result.textContent = `已保存 ${tasks.length} 项`;
			} catch (error) {
				result.textContent = error.message;
			} finally {
				save.disabled = false;
			}
		});
		const controls = node("div", "", "row"),
			result = node("small", state.follow?.length ? `已保存 ${state.follow.length} 项` : "");
		result.setAttribute("role", "status");
		controls.append(save, result);
		next.append(list, node("small", "仅保存到本机，不会自动执行。重新生成时会替换建议。"), controls);
	}
}
function messages() {
	const log = $("messages");
	log.replaceChildren();
	const available = !!state && !localOnly() && !active() && !pendingChat;
	$("bot-status").textContent = !state
		? "等待连接"
		: localOnly()
			? "对话记录"
			: pendingChat
				? "正在整理回答…"
				: active()
					? "整理中"
					: "个人数字资产";
	$("composer").hidden = localOnly();
	$("chat-scope").textContent = localOnly()
		? "连接 AI 服务后，就可以继续对话。"
		: state
			? "发送时将由配置的 AI 服务处理问题、近期对话与授权资料摘录。"
			: "请先连接本机 Yonder。";
	$("question").disabled = $("composer").querySelector("button").disabled = !available;
	for (const row of state?.history || []) {
		const answer = node("article");
		answer.append(prose(row.answer, row.evidence));
		addEvidence(answer, row.evidence);
		log.append(node("article", row.question, "mine"), answer);
	}
	if (pendingChat) log.append(node("article", pendingChat, "mine"));
	const prompts = $("suggestions");
	prompts.replaceChildren();
	if (!state)
		prompts.append(
			button("连接这台设备", () => {
				$("chat").close();
				connect();
			}),
		);
	if (available && !state.history?.length) {
		const questions = state.total
			? ["哪些年份留下的记录最多？", "有哪些事值得我明天跟进？"]
			: ["如何把这台电脑的相册接进来？"];
		for (const question of questions)
			prompts.append(
				button(question, () => {
					$("question").value = question;
					$("question").focus();
				}),
			);
	}
	const latest = log.querySelectorAll(".mine");
	log.scrollTop = latest.length ? latest[latest.length - 1].offsetTop - 12 : 0;
}
for (const control of document.querySelectorAll("[data-chat]")) {
	control.onclick = () => {
		$("chat").showModal();
		messages();
		$("question").focus();
	};
}
$("question").onkeydown = (e) => {
	if (e.key === "Enter" && !e.isComposing && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
		e.preventDefault();
		$("composer").requestSubmit();
	}
};
$("composer").onsubmit = async (e) => {
	e.preventDefault();
	const question = $("question").value.trim();
	if (!question || pendingChat || active() || !state || localOnly()) return;
	const version = revision;
	pendingChat = question;
	$("question").value = "";
	messages();
	try {
		await api("chat", { question });
		pendingChat = "";
		if (version === revision) await refresh();
	} catch (error) {
		pendingChat = "";
		if (version !== revision) return;
		$("question").value = question;
		messages();
		$("messages").append(node("p", error.message, "error"));
		$("messages").scrollTop = $("messages").scrollHeight;
	} finally {
		if ($("chat").open) $("question").focus();
	}
};
async function refresh() {
	clearTimeout(timer);
	const current = ++revision;
	try {
		const result = await api("state");
		if (revision !== current) return;
		state = result;
		$("connect").disabled = false;
		$("connect").querySelector("span").textContent = "选择资料来源";
		notice("hint", localOnly() ? localNotice : `已连接 ${state.device}。选择来源后才开始整理。`);
		notice("alert", state.error);
		report();
		messages();
		if (active()) timer = setTimeout(refresh, 1500);
	} catch (error) {
		notice("alert", `${error.message} 请刷新重试。`);
	}
}
async function mutate(action, body = {}) {
	const controls = [...$("actions").children];
	for (const control of controls) control.disabled = true;
	try {
		await api(action, body);
		revision++;
		pendingChat = "";
		$("question").value = "";
		if (controls[0]?.isConnected) dismiss();
		await refresh();
		if (action !== "report") window.scrollTo(0, 0);
	} catch (error) {
		for (const control of controls) control.disabled = false;
		notice(controls[0]?.isConnected ? "issue" : "alert", error.message);
	}
}
async function pairDevice(code) {
	const pair = await api("pair", { code });
	token = pair.token;
	sessionStorage.setItem(credential, token);
}
async function boot() {
	const code = new URLSearchParams(location.hash.slice(1)).get("pair");
	if (code) {
		history.replaceState(null, "", location.pathname);
		try {
			await pairDevice(code);
		} catch {
			notice("alert", "连接未成功。请重新打开本机的专属启动页。");
		}
	}
	if (token) await refresh();
	else {
		$("connect").disabled = false;
		notice("hint", "无需其他 AI 助手，也能直接开始。");
	}
}
boot();

$("question").oninput = () => {
	const q = $("question");
	q.style.height = "auto";
	q.style.height = `${Math.min(150, q.scrollHeight)}px`;
};
window.addEventListener("scroll", () => document.body.classList.toggle("scrolled", window.scrollY > 36), {
	passive: true,
});
