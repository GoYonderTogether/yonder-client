import type { ItemSummary } from "@yonder/protocol";
import { itemUpdatedAt } from "./item-updates.ts";

type ItemGroup = {
	item: ItemSummary;
	items: ItemSummary[];
	updatedAt: string;
	mark: string | null;
	pending: ItemSummary[];
};

const openStates = ["waiting_user", "running", "paused"] as const;
const isOpen = (item: ItemSummary) => openStates.some((state) => item.state === state);

// Legacy responses may put a finished retry before a question still awaiting an answer.
// Use the actual open execution for the status, link and local mark, just as a grouped response does.
export function activityItem({ item, pending, mark }: ItemGroup) {
	const open = !mark && isOpen(item) ? [item, ...pending] : pending;
	for (const state of openStates) {
		const active = open.find((row) => row.state === state);
		if (active) return { item: active, section: state, marked: false, pending: open.length - 1 };
	}
	return { item, section: "ended" as const, marked: Boolean(mark), pending: 0 };
}

// Legacy responses only. During a page refresh an older member can still reference an intermediate retry.
function rootKey(key: string, parents: Map<string, string>) {
	const visited = new Set<string>();
	let current = key;
	while (parents.has(current)) {
		if (visited.has(current)) return key;
		visited.add(current);
		current = parents.get(current) ?? current;
	}
	return current;
}

// One account's status feed, newest page first. Links, local marks and controls
// always target an original execution, never a synthetic group ID.
export function groupItems(items: readonly ItemSummary[], marks: readonly (string | null)[] = []) {
	const seen = new Set<string>();
	const parents = new Map<string, string>();
	const rows = items.flatMap((item, index) => {
		const key = JSON.stringify([item.botMemberId, item.source, item.id]);
		if (seen.has(key)) return [];
		seen.add(key);
		if (item.archived) return [];
		if (item.executionIds) {
			for (const id of item.executionIds) seen.add(JSON.stringify([item.botMemberId, item.source, id]));
		} else if (item.source === "subtask" && item.groupId?.trim() && item.groupId !== item.id) {
			parents.set(key, JSON.stringify([item.botMemberId, item.source, item.groupId]));
		}
		return [{ item, key, mark: marks[index] ?? null, updatedAt: itemUpdatedAt(item) }];
	});
	rows.sort(
		(a, b) =>
			Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || Date.parse(b.item.startedAt) - Date.parse(a.item.startedAt),
	);
	const groups = new Map<string, ItemGroup>();
	for (const { item, key, mark, updatedAt } of rows) {
		const group = item.executionIds ? key : rootKey(key, parents);
		const current = groups.get(group);
		if (!current) {
			groups.set(group, { item, items: [item], updatedAt, mark, pending: [] });
			continue;
		}
		current.items.push(item);
		if (!mark && isOpen(item)) current.pending.push(item);
	}
	return [...groups.values()];
}
