import { useEffect, useState } from "react";

/**
 * A live `matchMedia` answer. Used where the documented breakpoint (60rem / 40rem in DESIGN 3.1) is
 * about the whole window, not about the remaining space inside a pane, so `useLayoutMode`'s four
 * layout modes cannot express it.
 */
export function useMediaQuery(query: string): boolean {
	const [matches, setMatches] = useState(() =>
		typeof window === "undefined" || !window.matchMedia ? false : window.matchMedia(query).matches,
	);
	useEffect(() => {
		if (!window.matchMedia) return;
		const list = window.matchMedia(query);
		const update = () => setMatches(list.matches);
		update();
		list.addEventListener("change", update);
		return () => list.removeEventListener("change", update);
	}, [query]);
	return matches;
}
