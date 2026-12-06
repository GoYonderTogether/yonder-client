import { readUISizeChoice, type ThemeControl, useData } from "@yonder/ui-data";
import { UI_SIZE_CHOICES } from "@yonder/ui-tokens";
import { useEffect } from "react";
import { isTauri } from "../lib/keychain.ts";

export function useWebUiSizeShortcuts(setSize: ThemeControl["setSize"]) {
	const { storage } = useData();
	useEffect(() => {
		if (isTauri()) return;
		const onKey = (event: KeyboardEvent) => {
			if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return;
			const delta = event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : 0;
			if (delta === 0) return;
			// Consume the shortcut even at the limits so it doesn't switch to browser zoom.
			event.preventDefault();
			const current = readUISizeChoice(storage);
			const next = UI_SIZE_CHOICES[UI_SIZE_CHOICES.indexOf(current) + delta];
			if (next) setSize(next);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [storage, setSize]);
}
