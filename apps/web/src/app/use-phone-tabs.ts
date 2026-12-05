import { BOT_VISITS, locate, MOBILE_TABS } from "@yonder/ui-shell";
import type { usePageNavigation } from "./use-page-navigation.ts";

export const MAIN_BOT_PATH = "/ai";

const pathname = (path: string | null) => path?.split(/[?#]/)[0] ?? null;

/** A dock tab's root. Another own Bot's chat is a root of the AI tab; tasks are not a dock tab. */
function isTabLevel(path: string) {
	const located = locate(path);
	if (!located?.tab || !(MOBILE_TABS as readonly string[]).includes(located.tab)) return false;
	if (located.tab === "ai")
		return located.detail.length === 0 || (located.detail.length === 1 && located.detail[0] !== BOT_VISITS);
	return located.detail.length === 0;
}

/** Tapping the tab already open: a list goes back to its top, the main Bot to its latest message. */
function scrollHome(chat: boolean) {
	const scroller = document.querySelector<HTMLElement>(
		chat ? "main [data-frame-scroll], main .overflow-y-auto" : "aside [data-frame-scroll]",
	);
	const reduceChatMotion = chat && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	scroller?.scrollTo({ top: chat ? scroller.scrollHeight : 0, behavior: reduceChatMotion ? "instant" : "smooth" });
}

/**
 * On a phone the main Bot is the first tab, so moving between it and the other tab roots is a
 * tab switch, not a push; switching to another own Bot replaces the current one. The main Bot stays beneath the other tabs in history: Android Back and
 * the browser's Back from any other tab root land on it, and Back on it leaves the app.
 * Everything below a tab root still opens as a pushed page; the computer opens every destination
 * as before.
 */
export function usePhoneTabs(navigation: ReturnType<typeof usePageNavigation>, phone: boolean, onMainBot: boolean) {
	return {
		go(target: string) {
			if (!phone || !isTabLevel(pathname(target) ?? target)) return navigation.open(target);
			const destination = pathname(target) ?? target;
			if (destination === navigation.current()) return scrollHome(onMainBot);
			// A tab root already beneath this page (the main Bot, or this tab's own root under one
			// of its pages) is returned to, so tapping a tab never stacks a second copy of it.
			if (destination === MAIN_BOT_PATH || navigation.visited(destination)) return navigation.back(target);
			if (onMainBot && locate(destination)?.tab === "ai") return navigation.replace(target);
			if (onMainBot) return navigation.open(target);
			return navigation.replace(target);
		},
		/** Leaving a page opened from the main Bot returns to it rather than to that page's own tab. */
		backToMainBot() {
			const previous = navigation.previous();
			if (!phone || !previous || pathname(previous) !== MAIN_BOT_PATH) return false;
			navigation.back(previous);
			return true;
		},
	};
}
