import { BOT_VISITS, BOT_VISITS_PATH, locate, type TabId, tabPath } from "@yonder/ui-shell";
import { useCallback, useRef } from "react";
import { parsePath } from "react-router";
import { memoryDetailParent } from "../pages/memory/memory-view.ts";
import { PEOPLE_CONTACTS_PATH, PEOPLE_PATH } from "./conversation-path.ts";
import { peopleActionParent } from "./people-action.ts";
import { settingsPagePaths } from "./settings-navigation.ts";
import type { PageNavigationState, usePageNavigation } from "./use-page-navigation.ts";
import { MAIN_BOT_PATH, type usePhoneTabs } from "./use-phone-tabs.ts";

// The record keeps its own filters and original file even when its task is no longer readable.
export function recordDetailTarget(state: PageNavigationState | null) {
	if (typeof state?.fromRecord !== "string" || !state.fromRecord) return;
	const origin = parsePath(state.tabLocation ?? "");
	const source = origin.pathname === "/memory" ? origin : {};
	const params = new URLSearchParams(source.search);
	const alreadyOpen = params.get("record") === state.fromRecord;
	params.set("record", state.fromRecord);
	return {
		to: `/memory?${params}${source.hash ?? ""}`,
		state: state.recordParentState ?? { recordParent: true },
		alreadyOpen,
	};
}

// A task can remount the frame. The pushed entry still identifies its opener.
export function hasTaskOpener(state: PageNavigationState | null) {
	if (state?.fromBotActivity || state?.fromRecord) return true;
	const path = state?.tabLocation?.split(/[?#]/)[0];
	const source = path ? locate(path) : null;
	return source?.tab === "ai" || (source?.tab === "tasks" && !source.detail.length);
}

/** Back, Escape and swipe all read the current route, including from a departing layer. */
export function useFrameBack({
	navigation,
	tabs,
	tab,
	tabLocation,
	splitMe,
}: {
	navigation: ReturnType<typeof usePageNavigation>;
	tabs: ReturnType<typeof usePhoneTabs>;
	tab: TabId;
	tabLocation: string;
	splitMe: boolean;
}) {
	const back = () => {
		const live = locate(navigation.current());
		const liveMeOpen = live !== null && live.tab === null;
		if (live?.tab === "ai" && live.detail[0] === BOT_VISITS && live.detail[1]) return navigation.back(BOT_VISITS_PATH);
		if (live?.tab === "ai" && live.detail[0] === BOT_VISITS) return navigation.back(MAIN_BOT_PATH);
		if (
			live?.tab === "ai" &&
			live.detail[0] !== BOT_VISITS &&
			(navigation.currentState()?.fromTimeline || navigation.currentState()?.fromRecord)
		)
			return navigation.returnToSource();
		if (live?.tab === "tasks" && live.detail.length && hasTaskOpener(navigation.currentState()))
			return navigation.returnToSource();
		if (live?.tab === "people" && live.detail.length) {
			const actionParent = peopleActionParent(live.detail, navigation.previous());
			if (actionParent) return navigation.back(actionParent);
			if (live.detail[0] === "contacts" && live.detail[1]) {
				return navigation.back(
					live.detail[1] === "requests" && live.detail[2] ? `${PEOPLE_CONTACTS_PATH}/requests` : PEOPLE_CONTACTS_PATH,
				);
			}
			const previous = navigation.previous();
			return navigation.back(previous?.startsWith(PEOPLE_CONTACTS_PATH) ? previous : PEOPLE_PATH);
		}
		if (!liveMeOpen && tabs.backToMainBot()) return;
		if (live?.tab === "memory") {
			const source = navigation.currentState();
			if (
				source?.fromMemoryFolders ||
				((live.detail[0] === "files" || live.detail[0] === "people") && source?.fromFileLink)
			)
				return navigation.returnToSource();
			const previous = navigation.previous();
			if (live.detail[0] === "about" && previous?.split(/[?#]/)[0] === "/memory") return navigation.back(previous);
			return navigation.back(memoryDetailParent(live.detail));
		}
		if (!liveMeOpen) return navigation.back(tabPath(live?.tab ?? tab));
		const state = navigation.currentState();
		const parent = settingsPagePaths(live.detail, state?.deviceOrigin).at(-2);
		if (live.detail[0] === "quota" && state?.fromChatQuota) return navigation.returnToSource();
		if (live.detail[0] === "bots" && !parent && state?.fromBotActivity) return navigation.returnToSource();
		// A connector child can remount the frame and lose its in-memory trail. Pop the actual
		// opener so its source (a task, chat or Settings) and its own Back action survive.
		if (parent === "/me/connectors" && state?.fromConnectorPage) return navigation.returnToSource();
		if (parent) return navigation.back(parent);
		if (
			live.detail[0] === "connectors" &&
			(state?.fromTaskSources || navigation.previous()?.split(/[?#]/)[0] === tabLocation.split(/[?#]/)[0])
		)
			return navigation.returnToSource();
		if (live.detail.length && !splitMe) return navigation.back("/me");
		return navigation.back(tabLocation);
	};
	const backRef = useRef(back);
	backRef.current = back;
	return useCallback(() => backRef.current(), []);
}
