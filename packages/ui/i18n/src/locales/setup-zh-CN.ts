import type { SetupMessages } from "./setup-en.ts";

/** 注册后的首次设置：极简认识你的 Bot + 可选本机连接器。 */
export const setupMessagesZhCN: SetupMessages = {
	progress: "设置进度",
	stepBot: "你的 Bot",
	stepConnect: "本机能力",
	botTitle: "你好，我是 {{name}}。",
	rename: "换个名字",
	greeting: "想聊什么，直接告诉我就好。",
	discard: "放弃未保存的修改",
	connectOptional: "可以直接开始聊天，稍后再到设置里连接应用。",
	botNameLabel: "Bot 名字",
	botAvatarEdit: "点击更换 Bot 头像",
	connectTitle: "让 Yonder 更了解你",
	connectMacTitle: "让 Yonder 在这台 Mac 上也能帮你",
	connectIphoneTitle: "让 Yonder 也能在 iPhone 上帮你",
	connectPrivacy: "只访问你允许的内容，随时可在「连接应用」中断开。",
	connectDone: "继续",
	start: "开始聊天",
	finishFailed: "暂时无法完成设置，请重试。",
};
