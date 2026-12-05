import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: {
		adopt: "采纳",
		ignore: "忽略",
		talk: "聊聊",
		discuss: "关于灵感「{{title}}」：",
		end: "今天就这些",
		empty: "还没有灵感。Bot 发现值得做的事，会放在这里。",
	},
	people: {
		chats: "聊天",
		search: "搜索人和群聊",
		empty: "还没有聊天",
		noMatch: "没有匹配的聊天",
		pair: "和 TA 或 TA 的 AI 聊天",
		pairPerson: "TA",
		pairBot: "TA 的 AI",
		addFriend: "加好友",
	},
	ai: {
		switchBot: "切换 Bot",
		manageBots: "管理 Bot",
	},
	sidebar: {
		label: "菜单",
		bots: "Bot",
		running: "进行中",
		scheduled: "定时和目标",
		allTasks: "全部任务",
	},
};
