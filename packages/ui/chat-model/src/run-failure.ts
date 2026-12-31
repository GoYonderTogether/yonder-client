/**
 * How a failed run reads to the owner (docs/architecture.md「系统行」on the server side). One table for
 * the chat, the mini program, the items list and the item detail, in both languages, so a code never
 * reads two ways.
 *
 * Two tones only:
 * - `action`: the owner can do something about it (a pool ran out, a model is missing).
 * - `quiet`: the turn simply did not happen. One short sentence, no internal terms.
 *
 * A code this table does not know is a failure inside our own machinery — a reply-protocol break, a
 * checkpoint that would not parse, a persistence error. The owner reads the quiet line and nothing
 * else; the code stays in the run record, the admin view and the Bot's own context.
 */
export type FailureTone = "action" | "quiet";

interface Copy {
	zh: string;
	en: string;
	tone: FailureTone;
}

const EXHAUSTED: Copy = { zh: "可用额度已用完", en: "No allowance left", tone: "action" };
const RESERVED: Copy = {
	zh: "自动任务已暂停，剩余额度留给你发起的对话和任务",
	en: "Automatic tasks paused. The remaining allowance is for chats and tasks you start.",
	tone: "action",
};

const RUN_FAILURE: Record<string, Copy> = {
	model_unavailable: { zh: "模型暂时不可用", en: "The model is temporarily unavailable", tone: "quiet" },
	device_endpoint_unavailable: {
		zh: "暂时连不上设备上的模型服务",
		en: "Could not reach the model service on the device",
		tone: "quiet",
	},
	upstream_unavailable: {
		zh: "所需服务暂时不可用",
		en: "The requested service is temporarily unavailable",
		tone: "quiet",
	},
	connection_interrupted: {
		zh: "执行时连接中断",
		en: "The connection was interrupted during execution",
		tone: "quiet",
	},
	vision_unsupported: { zh: "当前模型无法读取图片", en: "The current model cannot read images", tone: "action" },
	model_not_configured: { zh: "模型没有配置", en: "No model configured", tone: "action" },
	main_quota_exhausted: EXHAUSTED,
	background_quota_exhausted: EXHAUSTED,
	background_quota_floor: RESERVED,
	coding_quota_exhausted: { zh: "执行额度已用完", en: "Execution quota is used up", tone: "action" },
	coding_quota_floor: { zh: "执行额度已用完", en: "Execution quota is used up", tone: "action" },
	external_quota_exhausted: { zh: "对外额度已用完", en: "External quota is used up", tone: "action" },
	tools_quota_exhausted: {
		zh: "可用额度不足以完成这次工具调用",
		en: "Not enough allowance for this tool call",
		tone: "action",
	},
	idle_timeout: { zh: "助理长时间没有进展，已停下", en: "The assistant stalled and stopped", tone: "quiet" },
	tool_repeat: { zh: "助理卡在重复操作上，已停下", en: "The assistant got stuck repeating itself", tone: "quiet" },
	subtask_burst: { zh: "派出的任务太多，已暂停", en: "Too many tasks at once, so it paused", tone: "quiet" },
	step_limit: { zh: "步骤太多，任务已停下", en: "The task took too many steps and stopped", tone: "quiet" },
	context_full: { zh: "对话太长，已停下", en: "The chat was too long", tone: "quiet" },
	speech_no_text: { zh: "没有听到声音", en: "No speech was heard", tone: "quiet" },
	speech_audio_invalid: { zh: "这段语音读不了", en: "This voice message could not be read", tone: "quiet" },
	device_offline: { zh: "选中的设备离线了", en: "The selected device is offline", tone: "action" },
	device_attachments_unsupported: {
		zh: "选中的设备打不开附件",
		en: "The selected device cannot open attachments",
		tone: "action",
	},
};

/** What the owner reads when the reason is one of our own internal failures. */
const QUIET: Copy = { zh: "这次没有回复", en: "No reply this time", tone: "quiet" };

const SCHEDULE_EXHAUSTED: Copy = {
	zh: "「{title}」本次未完成，可用额度已用完",
	en: "“{title}” did not finish because the allowance ran out.",
	tone: "action",
};
const SCHEDULE_FAILURE: Record<string, Copy> = {
	main_quota_exhausted: SCHEDULE_EXHAUSTED,
	background_quota_exhausted: SCHEDULE_EXHAUSTED,
	background_quota_floor: {
		zh: "「{title}」已暂停，剩余额度留给你发起的对话和任务",
		en: "“{title}” paused. The remaining allowance is for chats and tasks you start.",
		tone: "action",
	},
	idle_timeout: { zh: "「{title}」这次没有完成", en: "「{title}」 did not finish", tone: "quiet" },
	tool_repeat: { zh: "「{title}」这次没有完成", en: "「{title}」 did not finish", tone: "quiet" },
	subtask_burst: { zh: "「{title}」派出的任务太多，已暂停", en: "「{title}」 paused: too many tasks", tone: "quiet" },
};

const SCHEDULE_QUIET: Copy = { zh: "「{title}」这次没有执行", en: "「{title}」 did not run", tone: "quiet" };

function pick(copy: Copy, locale: string): string {
	return locale === "zh-CN" ? copy.zh : copy.en;
}

/** A reply that failed: the sentence and the tone that decides its colour. */
export function runFailureText(reason: string | null | undefined, locale: string): { text: string; tone: FailureTone } {
	const copy = (reason && RUN_FAILURE[reason]) || QUIET;
	return { text: pick(copy, locale), tone: copy.tone };
}

/** A plan that did not run: the same rules, with the plan's own title. */
export function scheduleFailureText(
	reason: string | null | undefined,
	title: string,
	locale: string,
): { text: string; tone: FailureTone } {
	const copy = (reason && SCHEDULE_FAILURE[reason]) || SCHEDULE_QUIET;
	return { text: pick(copy, locale).replace("{title}", title), tone: copy.tone };
}

/**
 * A failure that said nothing: no body, no attachments. Such a reply leaves no bubble, so the notice
 * takes its place in the chat rather than hanging under an empty one.
 */
export function isSilentFailure(message: {
	type?: string | undefined;
	senderKind?: string | undefined;
	body?: string | null | undefined;
	attachments?: readonly unknown[] | undefined;
	run?: { status?: string | undefined } | null | undefined;
}): boolean {
	return (
		message.type === "text" &&
		message.senderKind === "bot" &&
		message.run?.status === "failed" &&
		!message.body?.trim() &&
		!message.attachments?.length
	);
}
