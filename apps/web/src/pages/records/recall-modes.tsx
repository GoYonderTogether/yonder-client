import { FolderClosed, Hash, History, Images, Map as MapIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router";
import { modes } from "./recall-model.ts";

const icons = { timeline: History, media: Images, map: MapIcon, topics: Hash, files: FolderClosed };

export function recallMode(params: URLSearchParams) {
	const selected = modes.find((m) => m === params.get("mode")) ?? "timeline";
	// Older links opened the gallery through the media file filter.
	return selected === "files" && params.get("type") === "media" ? "media" : selected;
}

export function RecallModes({ sidebar = false }: { sidebar?: boolean }) {
	const { t } = useTranslation();
	const [params, setParams] = useSearchParams();
	const { state } = useLocation();
	const mode = recallMode(params);
	function choose(next: typeof mode) {
		if (next === mode && !params.has("record") && params.get("view") === "recall") return;
		const url = new URLSearchParams(params);
		url.set("view", "recall");
		url.set("mode", next);
		url.delete("record");
		url.delete("type");
		setParams(url, { replace: true, state: state?.recallTag ? { recallTag: state.recallTag } : null });
	}
	return (
		<nav className={sidebar ? "record-nav recall-sidebar" : "recall-modes"} aria-label={t("recall.modes")}>
			{modes.map((id) => {
				const Icon = icons[id];
				const current = params.get("view") === "folders" ? id === "files" : mode === id;
				return (
					<button key={id} type="button" aria-current={current ? "page" : undefined} onClick={() => choose(id)}>
						{sidebar && <Icon size={19} aria-hidden />}
						{t(id === "media" ? "recall.album" : `recall.${id}`)}
					</button>
				);
			})}
		</nav>
	);
}
