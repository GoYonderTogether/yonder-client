import { Button } from "@yonder/ui-components";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	browserEngineIssue,
	type ExternalBrowserEngine,
	readTaskBrowserEngines,
	selectTaskBrowserEngine,
	type TaskBrowserEngines,
} from "../../../lib/task-browser-engines.ts";
import { TaskBrowserEngineDialog } from "../../shared/task-browser-engine-dialog.tsx";

export function BrowserEngineSetting() {
	const { t } = useTranslation();
	const [state, setState] = useState<TaskBrowserEngines | null>();
	const [engine, setEngine] = useState<ExternalBrowserEngine>();
	const refresh = useCallback(async () => {
		setState(undefined);
		setState((await readTaskBrowserEngines().catch(() => null)) ?? null);
	}, []);

	useEffect(() => {
		if (!engine) void refresh();
	}, [engine, refresh]);

	async function selectBuiltin() {
		setState(undefined);
		try {
			await selectTaskBrowserEngine({ engine: "builtin" });
			void refresh();
		} catch {
			setState(null);
		}
	}

	if (state === undefined) return null;
	const issue = state ? browserEngineIssue(state) : "nav.browserActionFailed";
	const selected = state?.selected;
	const disconnected =
		state &&
		selected !== "builtin" &&
		(!state.daemonRunning || !state.profiles.some((p) => p.engine === selected && p.id === state.browserId));
	return (
		<li className="px-[var(--spacing-4)] pb-[var(--spacing-2)] text-caption">
			{issue ? (
				<span>{t(issue, { version: state?.daemonVersion })}</span>
			) : disconnected ? (
				<span>{t("connectors.browser.disconnected", { name: selected === "chrome" ? "Chrome" : "Edge" })}</span>
			) : null}
			<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
				{issue ? (
					<Button size="sm" variant="link" onClick={() => void refresh()}>
						{t("nav.browserEngineRefresh")}
					</Button>
				) : (
					(["chrome", "edge"] as const).map((id) => (
						<Button
							key={id}
							size="sm"
							aria-pressed={selected === id}
							variant={selected === id ? "primary" : "secondary"}
							onClick={() => setEngine(id)}
						>
							{id === "chrome" ? "Chrome" : "Edge"}
						</Button>
					))
				)}
				{state &&
					(selected === "builtin" ? (
						<span className="text-[var(--color-text-secondary)]">{t("connectors.browser.builtin")}</span>
					) : (
						<Button size="sm" variant="link" onClick={() => void selectBuiltin()}>
							{t("nav.browserEngineBuiltin")}
						</Button>
					))}
			</div>
			{engine ? <TaskBrowserEngineDialog engine={engine} close={() => setEngine(undefined)} /> : null}
		</li>
	);
}
