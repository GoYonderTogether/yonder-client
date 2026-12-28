import type { PricingMessages } from "./pricing-en.ts";

export const pricingMessagesZhCN: PricingMessages = {
	title: "点数使用说明",
	preview:
		"每个方案都有每日点数，北京时间 04:00 自动恢复，未用完的部分不累积。付费会员每 30 天另有一笔点数，可以集中使用。",
	usageTitle: "哪些操作会消耗额度？",
	usage: "对话、任务和工具共用每日额度。整理录音、处理文件或搜索网页时，实际用量会随处理内容和执行步骤而变化。",
	balanceTitle: "怎么查看用量？",
	balance: "登录后打开「额度」，查看今日剩余和下次恢复时间。在「使用记录」里可以查看具体任务的用量。",
	refillTitle: "今日额度用完了怎么办？",
	refill:
		"可以使用重置卡补回今天已用的点数，最多补到每日上限，也不会超过卡片面额。未用足的卡片点数不保留。也可以使用套餐额外点数或充值，充值点数长期有效。",
	subscriptionTitle: "开通和续费后，点数什么时候到账？",
	subscription:
		"首次开通立即到账，当天只补每日点数的差额。同档续费后，额外点数立即到账，会员期延长 30 天。不会自动扣款。",
	upgradeTitle: "升级后，原方案还可以用吗？",
	upgrade:
		"全价购买更高档后，新方案立即生效 30 天。原方案剩余天数暂停，新方案到期后自动恢复。原有额外点数仍按原日期到期。会员期内不能购买更低档。",
	purpose: {
		main: "与你的 Bot 聊天",
		background: "定时任务、录音笔记等后台工作",
		coding: "使用连接器的子任务",
		external: "其他人通过分享和你的 Bot 聊天",
		tools: "联网搜索、网页读取等按次计费的工具",
	},
};
