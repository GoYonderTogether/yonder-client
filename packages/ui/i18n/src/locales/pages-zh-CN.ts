import type { pagesEn } from "./pages-en.ts";

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };

export const pagesZhCN: Shape<typeof pagesEn> = {
	ideas: { explore: "探索记录", snapshot: "上下文快照 · {{date}}" },
	people: {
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
