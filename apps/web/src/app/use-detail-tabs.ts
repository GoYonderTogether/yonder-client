import { useData } from "@yonder/ui-data";
import type { SidePanelControls } from "@yonder/ui-shell";
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import {
	detailScope,
	emptyDetail,
	entryKey,
	loadDetailTabs,
	type SideEntry,
	type DetailState as State,
	saveDetailTabs,
	type DetailTab as Tab,
	withoutDetailTabs,
} from "./detail-tab-state.ts";

export { entryKey, type SideEntry } from "./detail-tab-state.ts";

function depthOf(state: unknown, id: string) {
	const detail = (state as { detailHistory?: { id: string; depth: number } } | null)?.detailHistory;
	return detail?.id === id ? detail.depth : 0;
}

const opener = () => (document.activeElement instanceof HTMLElement ? document.activeElement : null);

function focusAfterRemoval(target: HTMLElement | null | undefined) {
	if (!target) return;
	requestAnimationFrame(() => {
		if (target.isConnected && !target.closest("[inert], [hidden]")) target.focus({ preventScroll: true });
	});
}

function focusSelectedTab() {
	requestAnimationFrame(() =>
		document
			.querySelector<HTMLButtonElement>('[data-detail-pane] [role="tab"][aria-selected="true"]')
			?.focus({ preventScroll: true }),
	);
}

export function useDetailTabs(
	multiple: boolean,
	account: string | undefined,
	path: string,
	settings: boolean,
	[primary, wide]: readonly [string | undefined, boolean],
) {
	const { storage } = useData();
	const navigate = useNavigate();
	const location = useLocation();
	const navigationType = useNavigationType();
	const historyId = useId();
	const scope = multiple ? detailScope(path, primary, wide) : null;
	const scopeKey = account && scope ? `detail-tabs.v1.${account}.${scope}` : null;
	const snapshots = useRef(new Map<string, State>());
	const restore = () =>
		scopeKey ? (snapshots.current.get(scopeKey) ?? loadDetailTabs(storage, scopeKey)) : emptyDetail;
	const [stored, setStored] = useState(() => ({ account, path, scopeKey, ...restore() }));
	const [confirm, setConfirm] = useState<(() => void) | null>(null);
	const dirty = useRef(new Map<string, Set<string>>());
	const stale = stored.account !== account || stored.scopeKey !== scopeKey || (!multiple && stored.path !== path);
	let state: State = stored;
	if (stale) {
		if (stored.account !== account) snapshots.current.clear();
		state = restore();
		setStored({ account, path, scopeKey, ...state });
		if (confirm) setConfirm(null);
		dirty.current.clear();
	}
	const live = { state, account, path, scope, scopeKey, multiple, settings, routerState: location.state };
	const latest = useRef(live);
	latest.current = live;

	const writeHistory = useCallback(
		(depth: number) => {
			const live = latest.current;
			if (live.multiple) return;
			const previous = depthOf(live.routerState, historyId);
			if (depth < previous) void navigate(depth - previous);
			else if (depth > previous) {
				void navigate(live.path, { state: { ...live.routerState, detailHistory: { id: historyId, depth } } });
			}
		},
		[historyId, navigate],
	);

	const update = useCallback(
		(next: State) => {
			const { account, path, scopeKey } = latest.current;
			latest.current.state = next;
			if (scopeKey) {
				snapshots.current.set(scopeKey, next);
				saveDetailTabs(storage, scopeKey, next);
			}
			setStored({ ...next, account, path, scopeKey });
		},
		[storage],
	);
	const guard = useCallback((keys: readonly string[], execute: () => void, page?: string) => {
		const changed = keys.some((key) => (page ? dirty.current.get(key)?.has(page) : dirty.current.has(key)));
		if (changed) setConfirm(() => execute);
		else execute();
	}, []);
	const remove = useCallback(
		(keys: readonly string[], write = true) => {
			const current = latest.current.state;
			const next = withoutDetailTabs(current, keys);
			if (next === current) return;
			const paneHadFocus = opener()?.closest("[data-detail-pane]");
			const activeIndex = current.tabs.findIndex((tab) => tab.key === current.active);
			const activeRemoved = current.active !== null && keys.includes(current.active);
			for (const key of keys) dirty.current.delete(key);
			update(next);
			if (activeRemoved && write) writeHistory(0);
			if (activeRemoved && !next.tabs.length) {
				const previous = current.tabs[activeIndex];
				if (!latest.current.multiple) previous?.onReturn?.();
				focusAfterRemoval(previous?.entries[0]?.opener);
			} else if (activeRemoved && paneHadFocus) focusSelectedTab();
		},
		[update, writeHistory],
	);
	const removeEverywhere = useCallback(
		(keys: readonly string[], write = false) => {
			for (const [key, state] of snapshots.current) {
				if (key === latest.current.scopeKey) continue;
				const next = withoutDetailTabs(state, keys);
				if (next === state) continue;
				snapshots.current.set(key, next);
				saveDetailTabs(storage, key, next);
			}
			remove(keys, write);
		},
		[remove, storage],
	);
	const trim = useCallback(
		(tab: Tab, depth: number) => {
			const live = latest.current.state;
			for (const entry of tab.entries.slice(depth)) dirty.current.get(tab.key)?.delete(entry.key);
			if (!dirty.current.get(tab.key)?.size) dirty.current.delete(tab.key);
			update({
				...live,
				tabs: live.tabs.map((item) => (item === tab ? { ...tab, entries: tab.entries.slice(0, depth) } : item)),
			});
			focusAfterRemoval(tab.entries[depth]?.opener);
		},
		[update],
	);
	useLayoutEffect(() => {
		if (multiple || navigationType !== "POP") return;
		const tab = latest.current.state.tabs[0];
		if (!tab) return;
		const depth = depthOf(location.state, historyId);
		if (depth === 0) remove([tab.key], false);
		else if (depth < tab.entries.length) trim(tab, depth);
	}, [location, historyId, multiple, navigationType, remove, trim]);
	const open = useCallback(
		(value: SideEntry, { replaceStandalone }: { replaceStandalone?: SideEntry["kind"] } = {}) => {
			const key = entryKey(value);
			const current = latest.current.state;
			const before = current.tabs.find((tab) => tab.key === key);
			const source = current.tabs[0]?.entries[0]?.opener;
			const trigger = opener();
			const execute = () => {
				const { state: live, multiple, settings } = latest.current;
				const previous = live.tabs.find((tab) => tab.key === key);
				const old = previous?.entries[0]?.value;
				const data =
					old && dirty.current.has(key)
						? old
						: (value.kind === "member" || value.kind === "bot") && old?.kind === value.kind && !value.conversationId
							? { ...old, ...value, conversationId: old.conversationId }
							: value;
				const entry = {
					key,
					value: data,
					opener: previous?.entries[0]?.opener ?? (multiple ? trigger : (source ?? trigger)),
				};
				const tab: Tab = {
					key,
					entries: [entry, ...(previous?.entries.slice(1) ?? [])],
					settings,
					onReturn: multiple
						? undefined
						: (live.tabs[0]?.onReturn ?? (value.kind === "member" ? value.onReturn : undefined)),
				};
				const keep = replaceStandalone
					? live.tabs.filter(
							(item) =>
								item.key === key ||
								item.entries.length !== 1 ||
								item.entries[0]?.value.kind !== replaceStandalone ||
								dirty.current.has(item.key),
						)
					: live.tabs;
				const tabs = multiple
					? previous
						? keep.map((item) => (item.key === key ? tab : item))
						: [...keep, tab]
					: [tab];
				if (!multiple) for (const item of live.tabs) if (item.key !== key) dirty.current.delete(item.key);
				update({ tabs, active: key, expanded: true });
				writeHistory(tab.entries.length);
				if (multiple && trigger?.closest("[data-detail-tab-panel]")) focusSelectedTab();
			};
			if (latest.current.multiple || before) execute();
			else
				guard(
					current.tabs.map((tab) => tab.key),
					execute,
				);
		},
		[guard, update, writeHistory],
	);
	const push = useCallback(
		(value: SideEntry, tabKey?: string) => {
			const current = latest.current.state;
			const key = entryKey(value);
			const owner = tabKey ?? current.active;
			const tab = current.tabs.find((tab) => tab.key === owner);
			if (!tab) return open(value);
			if (tab.entries.at(-1)?.key === key) return;
			update({
				...current,
				tabs: current.tabs.map((item) =>
					item === tab ? { ...tab, entries: [...tab.entries, { key, value, opener: opener() }] } : item,
				),
			});
			writeHistory(tab.entries.length + 1);
		},
		[open, update, writeHistory],
	);
	const close = useCallback(
		(tabKey?: string) => {
			const key = tabKey ?? latest.current.state.active;
			if (key) guard([key], () => remove([key]));
		},
		[guard, remove],
	);
	const back = useCallback(
		(tabKey?: string, expected?: string) => {
			const current = latest.current.state;
			const tab = current.tabs.find((tab) => tab.key === (tabKey ?? current.active));
			const top = tab?.entries.at(-1);
			if (!tab || !top || (expected && top.key !== expected)) return;
			if (tab.entries.length === 1) return close(tab.key);
			guard(
				[tab.key],
				() => {
					const live = latest.current.state.tabs.find((item) => item.key === tab.key);
					if (live?.entries.at(-1)?.key !== top.key) return;
					trim(live, live.entries.length - 1);
					writeHistory(live.entries.length - 1);
				},
				top.key,
			);
		},
		[close, guard, trim, writeHistory],
	);
	const controlsFor = useCallback(
		(tabKey?: string, pageKey?: string): SidePanelControls => ({
			open: (page) => open({ kind: "page", page }),
			push: (page) => push({ kind: "page", page }, tabKey),
			openMember: (handle, title, onReturn) => open({ kind: "member", handle, title, onReturn }),
			back: (key) => back(tabKey, key),
			close: (key) => close(key ?? tabKey),
			...(tabKey && pageKey
				? {
						setDirty: (changed: boolean) => {
							if (latest.current.scopeKey !== scopeKey) return;
							const pages = dirty.current.get(tabKey) ?? new Set<string>();
							if (changed) {
								pages.add(pageKey);
								dirty.current.set(tabKey, pages);
							} else {
								pages.delete(pageKey);
								if (!pages.size) dirty.current.delete(tabKey);
							}
						},
					}
				: {}),
		}),
		[back, close, open, push, scopeKey],
	);
	const closeAll = (prepare?: () => Promise<boolean>) => {
		const keys = latest.current.state.tabs.map((tab) => tab.key);
		guard(keys, () => {
			if (!prepare) return remove(keys);
			void prepare().then((ready) => {
				if (ready) remove(keys);
			});
		});
	};
	const activate = (key: string) => {
		const { state, settings } = latest.current;
		const tabs = settings ? state.tabs.map((tab) => (tab.key === key ? { ...tab, settings } : tab)) : state.tabs;
		update({ tabs, active: key, expanded: true });
	};
	const move = (key: string, over: string) => {
		const live = latest.current.state;
		const next = [...live.tabs];
		const from = next.findIndex((tab) => tab.key === key);
		const to = next.findIndex((tab) => tab.key === over);
		const moved = next[from];
		if (!moved || to < 0 || from === to) return;
		next.splice(from, 1);
		next.splice(to, 0, moved);
		update({ ...live, tabs: next });
	};
	const blocksPop = useCallback(
		(next: unknown) => {
			const { multiple, state, routerState } = latest.current;
			const tab = state.tabs[0];
			if (multiple || !tab || !depthOf(routerState, historyId)) return false;
			const retained = depthOf(next, historyId);
			return tab.entries.slice(retained).some((entry) => dirty.current.get(tab.key)?.has(entry.key));
		},
		[historyId],
	);
	const blocksScope = (nextPath: string) =>
		latest.current.multiple && dirty.current.size > 0 && detailScope(nextPath, primary, wide) !== latest.current.scope;
	return {
		...state,
		scopeKey,
		open,
		push,
		back,
		close,
		closeAll,
		activate,
		move,
		collapse: () => update({ ...latest.current.state, expanded: false }),
		removeConversation: (id: string) => removeEverywhere([`group:${id}`], true),
		remove,
		removeEverywhere,
		controlsFor,
		controls: useMemo(() => controlsFor(), [controlsFor]),
		dirty: () => dirty.current.size > 0,
		blocksPop,
		blocksScope,
		confirm,
		clearConfirmation: () => setConfirm(null),
	};
}

export type DetailTabs = ReturnType<typeof useDetailTabs>;
