const $ = (s) => document.querySelector(s);
const source = $("#source"),
	ui = $("#state"),
	tools = $("#cap"),
	result = $("#read");
const version = "2025-11-25";
let session = "",
	abort = null,
	generation = 0,
	busy = false,
	online = false,
	id = 0;
const show = (state) => {
	ui.textContent = state;
	controls();
};
function controls() {
	source.disabled = busy || online;
	$("#go").disabled = !source.value || busy || online;
	$("#cancel").disabled = !busy;
	$("#test").disabled = !online || busy;
	$("#reconnect").disabled = !source.value || busy || !online;
	$("#stop").disabled = !online || busy;
}
async function rpc(method, params, sid, signal, notification = false) {
	const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
	if (sid) {
		headers["Mcp-Session-Id"] = sid;
		headers["MCP-Protocol-Version"] = version;
	}
	const request = { jsonrpc: "2.0", method, params };
	if (!notification) request.id = ++id;
	const r = await fetch("/mcp", { method: "POST", headers, body: JSON.stringify(request), signal });
	if (!r.ok) throw Error("连接不可用（HTTP " + r.status + "）");
	if (notification) {
		if (r.status !== 202) throw Error("初始化确认无效");
		return {};
	}
	const m = await r.json();
	if (m.jsonrpc !== "2.0" || m.id !== request.id || m.error) throw Error(m.error?.message || "协议返回无效");
	return { data: m.result, session: r.headers.get("Mcp-Session-Id") };
}
async function disconnect(sid) {
	if (!sid) return;
	const r = await fetch("/mcp", {
		method: "DELETE",
		headers: { "Mcp-Session-Id": sid, "MCP-Protocol-Version": version },
	});
	if (r.status !== 204 && r.status !== 404) throw Error("停用未获确认（HTTP " + r.status + "）");
}
async function connect(replace = false) {
	if (busy || source.value !== "fixture") return;
	const n = ++generation,
		old = session;
	let sid = "";
	busy = true;
	online = false;
	tools.textContent = "";
	result.textContent = "";
	abort = new AbortController();
	show(replace ? "正在重连…" : "正在连接…");
	try {
		if (old) await disconnect(old);
		session = "";
		const a = await rpc(
			"initialize",
			{ protocolVersion: version, capabilities: {}, clientInfo: { name: "Yonder fixture review", version: "1" } },
			null,
			abort.signal,
		);
		sid = a.session;
		if (generation !== n) {
			await disconnect(sid);
			return;
		}
		if (!sid || a.data.protocolVersion !== version || !a.data.capabilities.tools) throw Error("协议或能力不匹配");
		await rpc("notifications/initialized", undefined, sid, abort.signal, true);
		const b = await rpc("tools/list", {}, sid, abort.signal);
		if (generation !== n) {
			await disconnect(sid);
			return;
		}
		const names = Array.isArray(b.data.tools) ? b.data.tools.map((t) => t.name) : [];
		if (names.length !== 1 || names[0] !== "read_status") throw Error("能力不在测试许可内");
		session = sid;
		online = true;
		busy = false;
		tools.textContent = "实测可用：read_status（只读测试服务状态）";
		show("已连接 · 官方协议测试替身");
	} catch (e) {
		if (sid) await disconnect(sid).catch(() => {});
		if (generation !== n) return;
		busy = false;
		online = false;
		show(e.message === "Failed to fetch" ? "连接不可用，可重新尝试。" : e.message);
	}
}
source.onchange = controls;
$("#go").onclick = () => connect();
$("#reconnect").onclick = () => connect(true);
$("#cancel").onclick = () => {
	generation++;
	abort?.abort();
	busy = false;
	online = false;
	session = "";
	show("已取消 · 未启用");
};
$("#test").onclick = async () => {
	if (!online || busy) return;
	const on = session;
	try {
		const r = await rpc("tools/call", { name: "read_status", arguments: {} }, on);
		if (session === on) result.textContent = r.data.content[0].text;
	} catch (e) {
		if (session === on) result.textContent = e.message;
	}
};
$("#stop").onclick = async () => {
	if (!online || busy) return;
	busy = true;
	show("正在停用…");
	const sid = session;
	try {
		await disconnect(sid);
		session = "";
		online = false;
		result.textContent = "";
		tools.textContent = "";
		busy = false;
		show("已停用 · 会话已关闭");
	} catch (e) {
		busy = false;
		show(e.message);
	}
};
controls();
