import type { ReactNode, RefObject } from "react";
import { createContext, useContext } from "react";
import type { LayoutMode } from "../responsive/layout-mode.ts";

/** The shell owns the leading control, while each page supplies its center and right slots. */
export interface ShellChrome {
	mode: LayoutMode;
	desktop?: boolean;
	readingChat?: boolean;
	detail?: { path: string; onBack: () => void; active: boolean };
	contentCovered?: boolean;
	listVisible?: boolean;
	left: ReactNode;
	headerStatusHost?: ((host: HTMLDivElement | null) => void) | undefined;
	/** A control the shell owns at the trailing edge, such as the round close of a layer entered from the side. */
	right?: ReactNode;
	/** Opens the window's retained detail tabs when the pane is collapsed. */
	detailAction?: ReactNode;
	meOpen: boolean;
	scroll?: { key: string; positions: RefObject<Record<string, number>> };
}

const ShellContext = createContext<ShellChrome>({ mode: "wide", left: null, meOpen: false });

/** A floating page may add a short description to the shell's settings trigger. */
export const SettingsHintContext = createContext<string | undefined>(undefined);

export const ShellProvider = ShellContext.Provider;

export function useShellChrome(): ShellChrome {
	return useContext(ShellContext);
}
