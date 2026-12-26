import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: { explore: "探索记录", snapshot: "上下文快照 · {{date}}" },
	people: {
		directRead: "双方主 Bot 可查聊天，不会插话",
		groupRead: "成员主 Bot 可查群聊，不会插话",
		groupMinimum: "至少选择两位好友",
		forwardCopy: "转发会发送副本，撤回原消息不会收回副本。",

		chats: "聊天",
		search: "搜索人和群聊",
		empty: "还没有聊天",
		selectChat: "选择聊天",
		noMatch: "没有匹配的聊天",
		chatWith: "和{{name}}聊",
		botCaption: "{{name}} · AI",
		addFriend: "加好友",
	},
	ai: {},
};
