import type { TabId } from "../navigation/routes.ts";

/** `count` is shown as a number; with no count, `dot` shows a plain dot. */
export interface TabUnread {
	count: number;
	dot?: boolean;
	label: string;
}

export type TabUnreadMap = Partial<Record<TabId, TabUnread>>;
