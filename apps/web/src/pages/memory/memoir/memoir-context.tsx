import { createContext, useContext } from "react";
import type { MemoirEvent, MemoirTheme } from "./memoir-data.ts";
export const MemoirContext = createContext<{
	events: Record<string, MemoirEvent>;
	themes: MemoirTheme[];
	onTheme: (id: string) => void;
}>({ events: {}, themes: [], onTheme: () => {} });
export const useMemoirContext = () => useContext(MemoirContext);
