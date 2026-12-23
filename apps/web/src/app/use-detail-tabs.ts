import { useData } from "@yonder/ui-data";
import { locate, type SidePanelControls } from "@yonder/ui-shell";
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

// Only a recording reader has a nested trail on desktop. Other tabs keep independent histories.
function trailId(id: string, multiple: boolean, key: string | null) {
	return multiple && key?.startsWith("meeting:") ? id + key : id;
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

// Recording and live runner-browser sessions are independent work, not chat details.
function independentWorkspace(entry: SideEntry | undefined) {
	return (
		entry?.kind === "recording" ||
		entry?.kind === "ai" ||
		(entry?.kind === "page" && entry.page.key.startsWith("task-browser:"))
	);
}

function keepChatDetail(state: State): State {
	const active = state.tabs.find((tab) => tab.key === state.active);
	const tabs = state.tabs.filter((tab) => tab === active || independentWorkspace(tab.entries[0]?.value));
	return tabs.length === state.tabs.length ? state : { ...state, tabs };
}

export function useDetailTabs(
	multiple: boolean,
	account: string | undefined,
	path: string,
	settings: boolean,
	primary: string | undefined,
	replaceChatPeers = locate(path.split(/[?#]/, 1)[0] ?? "")?.tab === "ai",
	manualChatStatus = false,
) {
	const { storage } = useData();
	const navigate = useNavigate();
	const location = useLocation();
	const navigationType = useNavigationType();
	const historyId = useId();
	const scope = multiple ? detailScope(path, primary) : null;
	const scopeKey = account && scope ? `detail-tabs.v1.${account}.${scope}` : null;
	const resourceScope = account ? JSON.stringify([account, scope ?? detailScope(path, primary)]) : undefined;
	const snapshots = useRef(new Map<string, State>());
	const restore = () => {
		if (!scopeKey) return emptyDetail;
		const restored = snapshots.current.get(scopeKey) ?? loadDetailTabs(storage, scopeKey);
		const next = replaceChatPeers ? keepChatDetail(restored) : restored;
		const entry = next.tabs.find(({ key }) => key === next.active)?.entries[0]?.value;
		return manualChatStatus && entry?.kind === "bot-status" ? { ...next, expanded: false } : next;
	};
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
	const live = {
		state,
		account,
		path,
		scope,
		scopeKey,
		multiple,
		settings,
		routerState: location.state,
		locationKey: location.key,
		replaceChatPeers,
	};
	const latest = useRef(live);
	latest.current = live;

	// A desktop reader can render before React Router commits the matching PUSH.
	// Remember its exact opener until the next location, so a fast Back still closes it.
	const pendingReader = useRef<{ id: string; openerKey: string; scopeKey: string | null } | null>(null);
	const writeHistory = useCallback(
		(depth: number, key: string | null) => {
			const live = latest.current;
			const id = trailId(historyId, live.multiple, key);
			if (live.multiple && id === historyId) return;
			const previous = depthOf(live.routerState, id);
			if (depth < previous) void navigate(depth - previous);
			else if (depth > previous) {
				if (live.multiple) pendingReader.current = { id, openerKey: live.locationKey, scopeKey: live.scopeKey };
				void navigate(live.path, { state: { ...live.routerState, detailHistory: { id, depth } } });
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
		(keys: readonly string[], write = true, restoreFocus = true) => {
			const current = latest.current.state;
			let next = withoutDetailTabs(current, keys);
			if (next === current) return;
			const paneHadFocus = opener()?.closest("[data-detail-pane]");
			const activeIndex = current.tabs.findIndex((tab) => tab.key === current.active);
			const activeRemoved = current.active !== null && keys.includes(current.active);
			if (
				latest.current.replaceChatPeers &&
				activeRemoved &&
				!independentWorkspace(current.tabs[activeIndex]?.entries[0]?.value)
			) {
				next = { ...next, expanded: false };
			}
			for (const key of keys) dirty.current.delete(key);
			update(next);
			if (activeRemoved && write) writeHistory(0, current.active);
			if (activeRemoved && !next.expanded) {
				const previous = current.tabs[activeIndex];
				if (!latest.current.multiple && previous?.onReturn) {
					// The phone popover restores its own history entry only after the child has popped.
					const kind = previous.entries[0]?.value.kind;
					if (write && (kind === "bot-page" || kind === "page"))
						window.addEventListener("popstate", previous.onReturn, { once: true });
					else previous.onReturn();
				}
				if (restoreFocus) focusAfterRemoval(previous?.entries[0]?.opener);
			} else if (restoreFocus && activeRemoved && paneHadFocus) focusSelectedTab();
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
	const previousLocation = useRef(location);
	useLayoutEffect(() => {
		const previous = previousLocation.current;
		previousLocation.current = location;
		if (previous === location) return;
		const pending = pendingReader.current;
		pendingReader.current = null;
		if (navigationType !== "POP") return;
		const { state } = latest.current;
		const tab = multiple ? state.tabs.find((item) => item.key === state.active) : state.tabs[0];
		if (!tab) return;
		const id = trailId(historyId, multiple, tab.key);
		if (multiple) {
			if (id === historyId || previous.pathname !== location.pathname) return;
			const immediateBack =
				pending?.id === id && pending.openerKey === location.key && pending.scopeKey === latest.current.scopeKey;
			if (!depthOf(previous.state, id) && !immediateBack) return;
		}
		const depth = depthOf(location.state, id);
		if (depth === 0) remove([tab.key], false);
		else if (depth < tab.entries.length) trim(tab, depth);
	}, [location, historyId, multiple, navigationType, remove, trim]);
	const open = useCallback(
		(
			value: SideEntry,
			{
				replaceStandalone,
				onReturn,
				onOpened,
			}: { replaceStandalone?: SideEntry["kind"]; onReturn?: () => void; onOpened?: () => void } = {},
		) => {
			const key = entryKey(value);
			const current = latest.current.state;
			const before = current.tabs.find((tab) => tab.key === key);
			const source = current.tabs.find((tab) => tab.key === current.active)?.entries[0]?.opener;
			const replacePeers = latest.current.replaceChatPeers && !independentWorkspace(value);
			const replaced = (tab: Tab) => !independentWorkspace(tab.entries[0]?.value);
			const trigger = opener();
			const execute = () => {
				const { state: live, multiple, settings } = latest.current;
				const previous = live.tabs.find((tab) => tab.key === key);
				const old = previous?.entries[0]?.value;
				const preservePrevious = !replacePeers;
				const data =
					old && preservePrevious && dirty.current.has(key)
						? old
						: (value.kind === "member" || value.kind === "bot") && old?.kind === value.kind && !value.conversationId
							? { ...old, ...value, conversationId: old.conversationId }
							: value;
				const entry = {
					key,
					value: data,
					opener:
						(preservePrevious ? previous?.entries[0]?.opener : undefined) ??
						(trigger?.closest("[data-detail-pane], [data-page-layer=side]") ? source : trigger) ??
						source ??
						null,
				};
				const tab: Tab = {
					key,
					entries: [entry, ...(preservePrevious ? (previous?.entries.slice(1) ?? []) : [])],
					settings,
					onReturn:
						onReturn ??
						(multiple
							? undefined
							: ((preservePrevious ? live.tabs[0]?.onReturn : undefined) ??
								(value.kind === "member" ? value.onReturn : undefined))),
				};
				const keep = replacePeers
					? live.tabs.filter((item) => item.key === key || !replaced(item))
					: replaceStandalone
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
				for (const item of live.tabs)
					if ((replacePeers && replaced(item)) || (!multiple && item.key !== key)) dirty.current.delete(item.key);
				update({ tabs, active: key, expanded: true });
				writeHistory(tab.entries.length, key);
				onOpened?.();
				if (multiple && trigger?.closest("[data-detail-tab-panel]")) focusSelectedTab();
			};
			if (replacePeers)
				guard(
					current.tabs.filter(replaced).map((tab) => tab.key),
					execute,
				);
			else if (latest.current.multiple || before) execute();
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
			writeHistory(tab.entries.length + 1, tab.key);
		},
		[open, update, writeHistory],
	);
	const close = useCallback(
		(tabKey?: string, { restoreFocus = true }: { restoreFocus?: boolean } = {}) => {
			const key = tabKey ?? latest.current.state.active;
			if (key) guard([key], () => remove([key], true, restoreFocus));
		},
		[guard, remove],
	);
	const back = useCallback(
		(tabKey?: string, expected?: string) => {
			const current = latest.current.state;
			const tab = current.tabs.find((tab) => tab.key === (tabKey ?? current.active));
			const top = tab?.entries.at(-1);
			if (!tab || !top || (expected && top.key !== expected)) return;
			if (tab.entries.length === 1) {
				if (latest.current.multiple && tab.onReturn)
					return guard([tab.key], () => {
						remove([tab.key]);
						tab.onReturn?.();
					});
				return close(tab.key);
			}
			guard(
				[tab.key],
				() => {
					const live = latest.current.state.tabs.find((item) => item.key === tab.key);
					if (live?.entries.at(-1)?.key !== top.key) return;
					trim(live, live.entries.length - 1);
					writeHistory(live.entries.length - 1, tab.key);
				},
				top.key,
			);
		},
		[close, guard, remove, trim, writeHistory],
	);
	const controlsFor = useCallback(
		(tabKey?: string, pageKey?: string): SidePanelControls => ({
			resourceScope,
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
		[back, close, open, push, resourceScope, scopeKey],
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
			const tab = multiple ? state.tabs.find((item) => item.key === state.active) : state.tabs[0];
			if (!tab) return false;
			const id = trailId(historyId, multiple, tab.key);
			if ((multiple && id === historyId) || !depthOf(routerState, id)) return false;
			const retained = depthOf(next, id);
			return tab.entries.slice(retained).some((entry) => dirty.current.get(tab.key)?.has(entry.key));
		},
		[historyId],
	);
	const blocksScope = (nextPath: string) =>
		latest.current.multiple && dirty.current.size > 0 && detailScope(nextPath, primary) !== latest.current.scope;
	return {
		...state,
		scopeKey,
		singleChatDetail:
			replaceChatPeers && !independentWorkspace(state.tabs.find((tab) => tab.key === state.active)?.entries[0]?.value),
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
