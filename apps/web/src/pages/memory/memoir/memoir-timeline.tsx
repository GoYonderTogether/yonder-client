import { Segmented } from "@yonder/ui-components";
import { useMe } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AttachmentPreview } from "../../../preview/attachment-preview.tsx";
import type { PreviewFile } from "../../../preview/file-kind.ts";
import { MemoryFilePage } from "../memory-file.tsx";
import { MemoryError, MemoryLoading } from "../memory-status.tsx";
import { BasicMemoryTimeline } from "../memory-timeline.tsx";
import { MemoirContext } from "./memoir-context.tsx";
import { memoirThemeAnchor } from "./memoir-data.ts";
import { MemoirView } from "./memoir-view.tsx";
import { useMemoir } from "./use-memoir.ts";
import "./memoir.css";

type Mode = "memoir" | "timeline";
export function MemoirTimeline({ initialEntry }: { initialEntry?: string | undefined }) {
	const { t } = useTranslation();
	const me = useMe().data;
	const memoir = useMemoir();
	const key = `yonder.memory.mode:${me?.member.id ?? ""}`;
	const [chosen, setChosen] = useState<{ key: string; mode: Mode } | null>(
		initialEntry ? { key, mode: "timeline" } : null,
	);
	const [entry, setEntry] = useState(initialEntry);
	const [theme, setTheme] = useState<string>();
	const [preview, setPreview] = useState<PreviewFile>();
	let saved: string | null = null;
	try {
		saved = localStorage.getItem(key);
	} catch {}
	const explicit = chosen?.key === key ? chosen.mode : saved;
	const preferred: Mode =
		explicit === "timeline" || explicit === "memoir"
			? explicit
			: window.location.hash.startsWith("#memory-week-")
				? "timeline"
				: memoir.path
					? "memoir"
					: "timeline";
	const mode: Mode = !memoir.path && !memoir.loading ? "timeline" : preferred;
	const choose = (next: Mode) => {
		setChosen({ key, mode: next });
		try {
			if (me) localStorage.setItem(key, next);
		} catch {}
	};
	const jump = (id: string) => {
		setEntry(id);
		choose("timeline");
	};
	const onTheme = (id: string) => {
		setTheme(id);
		choose("memoir");
	};
	useEffect(() => {
		if (mode !== "memoir" || !theme) return;
		const el = document.getElementById(memoirThemeAnchor(theme));
		if (el) {
			el.scrollIntoView({ block: "start" });
			setTheme(undefined);
		}
	}, [mode, theme]);
	return (
		<MemoirContext value={{ events: memoir.period?.events ?? {}, themes: memoir.themes, onTheme }}>
			<div className="memory-view-switcher memoir-mode">
				<Segmented
					size="page"
					aria-label={t("memory.memoirMode")}
					value={mode}
					onChange={(v) => choose(v as Mode)}
					options={[
						{ value: "memoir", label: t("memory.memoir"), disabled: !memoir.path },
						{ value: "timeline", label: t("memory.timeline") },
					]}
				/>
			</div>
			{memoir.error ? <MemoryError error={memoir.error} retry={() => window.location.reload()} /> : null}
			{mode === "memoir" && memoir.loading ? <MemoryLoading /> : null}
			{mode === "timeline" ? (
				<BasicMemoryTimeline initialEntry={entry} onEntryLanded={() => setEntry(undefined)} />
			) : memoir.period ? (
				<MemoirView
					period={memoir.period}
					themes={memoir.themes}
					onEntry={jump}
					onTimeline={() => choose("timeline")}
					onPhoto={setPreview}
				/>
			) : memoir.path ? (
				<MemoryFilePage path={memoir.path} onDeleted={() => choose("timeline")} />
			) : null}
			{mode === "memoir"
				? memoir.fallbacks.map((path) => <MemoryFilePage key={path} path={path} onDeleted={() => {}} />)
				: null}
			{preview ? <AttachmentPreview file={preview} onClose={() => setPreview(undefined)} /> : null}
		</MemoirContext>
	);
}
