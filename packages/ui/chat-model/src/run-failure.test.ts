import { runFailureText, scheduleFailureText } from "@yonder/chat-model";
import { describe, expect, it } from "vitest";

describe("run failure sentences", () => {
	it("says a pool that ran out, so the owner knows what to top up", () => {
		expect(runFailureText("main_quota_exhausted", "zh-CN")).toEqual({ text: "可用额度已用完", tone: "action" });
		expect(runFailureText("background_quota_floor", "en")).toEqual({
			text: "Automatic tasks paused. The remaining allowance is for chats and tasks you start.",
			tone: "action",
		});
	});

	it("distinguishes an automatic pause from a spent allowance for scheduled tasks", () => {
		expect(scheduleFailureText("background_quota_floor", "日报", "zh-CN").text).toBe(
			"「日报」已暂停，剩余额度留给你发起的对话和任务",
		);
		expect(scheduleFailureText("main_quota_exhausted", "日报", "zh-CN").text).toBe(
			"「日报」本次未完成，可用额度已用完",
		);
	});

	it.each([
		["model_unavailable", "模型暂时不可用", "The model is temporarily unavailable"],
		["device_endpoint_unavailable", "暂时连不上设备上的模型服务", "Could not reach the model service on the device"],
		["upstream_unavailable", "所需服务暂时不可用", "The requested service is temporarily unavailable"],
		["connection_interrupted", "执行时连接中断", "The connection was interrupted during execution"],
		["vision_unsupported", "当前模型无法读取图片", "The current model cannot read images"],
		["coding_quota_exhausted", "执行额度已用完", "Execution quota is used up"],
		["tool_repeat", "助理卡在重复操作上，已停下", "The assistant got stuck repeating itself"],
		["idle_timeout", "助理长时间没有进展，已停下", "The assistant stalled and stopped"],
	] as const)("describes %s in both languages without exposing diagnostics", (reason, zh, en) => {
		expect(runFailureText(reason, "zh-CN").text).toBe(zh);
		expect(runFailureText(reason, "en").text).toBe(en);
	});

	it("never shows our own reason codes, in either language", () => {
		for (const reason of ["reply_protocol", "persistence_error", "provider_http_502", "checkpoint_invalid_output: x"])
			expect(runFailureText(reason, "zh-CN")).toEqual({ text: "这次没有回复", tone: "quiet" });
		expect(runFailureText(null, "en")).toEqual({ text: "No reply this time", tone: "quiet" });
	});

	it("says what the owner can change: a long chat, an unreadable voice, an offline device", () => {
		expect(runFailureText("context_full", "zh-CN")).toEqual({ text: "对话太长，已停下", tone: "quiet" });
		expect(runFailureText("speech_no_text", "en")).toEqual({ text: "No speech was heard", tone: "quiet" });
		expect(runFailureText("device_offline", "en")).toEqual({ text: "The selected device is offline", tone: "action" });
	});
});
