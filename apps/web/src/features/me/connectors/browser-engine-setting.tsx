import type { ConnectorInstance } from "@yonder/protocol";
import { ListRow, Switch } from "@yonder/ui-components";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { onLocalFilesChanged } from "../../../lib/local-files.ts";
import {
	browserProfileIssue,
	browserSelection,
	type ExternalBrowserEngine,
	engineReady,
	readTaskBrowserEngines,
	selectTaskBrowserEngine,
	type TaskBrowserEngines,
} from "../../../lib/task-browser-engines.ts";
import { TaskBrowserEngineDialog } from "../../shared/task-browser-engine-dialog.tsx";

const engines = ["chrome", "edge"] as const;

function useEngines(enabled: boolean, grant?: ConnectorInstance) {
	const scope = grant && `${grant.deviceId}:${grant.id}`;
	const receipt = enabled ? (grant ? `${grant.revision}:${grant.status}` : "enabled") : undefined;
	const connectionId = grant?.id;
	const [state, setState] = useState<{ scope: string | undefined; value: TaskBrowserEngines | null }>();
	useEffect(() => {
		if (!receipt) {
			setState(undefined);
			return;
		}
		let revision = 0;
		let timer: ReturnType<typeof setTimeout>;
		async function read(retry: boolean) {
			const expected = ++revision;
			clearTimeout(timer);
			const next = await readTaskBrowserEngines().catch(() => null);
			if (expected !== revision) return;
			// The first device snapshot can precede activation of its native grant.
			if (!next && retry) timer = setTimeout(() => void read(false), 500);
			// A failed lookup cannot revoke a saved profile or prove that it is live.
			else
				setState((previous) => ({
					scope,
					value:
						next ??
						(scope && previous?.scope === scope && previous.value
							? { ...previous.value, daemonRunning: false, profiles: [] }
							: null),
				}));
		}
		const refresh = () => void read(true);
		refresh();
		const unsubscribe = onLocalFilesChanged((revoked) => {
			if (connectionId && revoked === connectionId) {
				revision++;
				clearTimeout(timer);
				setState(undefined);
			} else refresh();
		});
		window.addEventListener("focus", refresh);
		return () => {
			revision++;
			clearTimeout(timer);
			unsubscribe();
			window.removeEventListener("focus", refresh);
		};
	}, [receipt, scope, connectionId]);
	return enabled && state?.scope === scope ? state?.value : undefined;
}

export function useBrowserReady(enabled: boolean, grant?: ConnectorInstance) {
	const state = useEngines(enabled, grant);
	if (state === undefined) return undefined;
	return !!state && engines.some((id) => engineReady(state, id));
}

export function BrowserEngineSetting({ grant }: { grant?: ConnectorInstance }) {
	const { t } = useTranslation();
	const state = useEngines(true, grant);
	const [dialog, setDialog] = useState<{
		engine: ExternalBrowserEngine;
		viaSwitch: "connect" | "choose";
		expectedId?: string | undefined;
	}>();
	const [failed, setFailed] = useState<ExternalBrowserEngine>();
	return (
		<>
			{engines.map((id) => {
				const name = id === "chrome" ? "Chrome" : "Edge";
				const connected = !!state && engineReady(state, id);
				const saved = state && browserSelection(state, id);
				const profiles = state?.profiles.filter((item) => item.engine === id);
				const current = saved
					? connected
						? profiles?.find((item) => item.id === saved.id)
						: undefined
					: profiles?.length === 1
						? profiles[0]
						: undefined;
				const label = current?.label && current.label !== current.id ? current.label : undefined;
				const issue = state && browserProfileIssue(state, id);
				const choose = () => setDialog({ engine: id, viaSwitch: "choose" });
				function toggle(next: boolean) {
					setFailed(undefined);
					if (!next) {
						void selectTaskBrowserEngine({ engine: id, disconnect: true }).catch(() => setFailed(id));
						return;
					}
					// The cached label identifies the user's choice. Only a fresh lookup may connect it.
					setDialog({
						engine: id,
						viaSwitch: (profiles?.length ?? 0) > 1 ? "choose" : "connect",
						expectedId: current?.id,
					});
				}
				return (
					<ListRow
						key={id}
						title={name}
						subtitle={
							failed === id
								? t("connectors.connectFailed")
								: saved && !connected
									? t("connectors.browser.disconnected", { name })
									: label
						}
						disabled={state === undefined}
						onClick={saved || issue || label ? choose : () => toggle(true)}
						trailing={
							issue || saved || label ? (
								<span className="text-caption text-[var(--color-accent-text)]">
									{t(issue || "nav.browserSwitchProfile")}
								</span>
							) : null
						}
						endAction={
							<Switch
								aria-label={name}
								checked={!!saved}
								disabled={state === undefined}
								onChange={(event) => toggle(event.target.checked)}
							/>
						}
					/>
				);
			})}
			{dialog ? <TaskBrowserEngineDialog {...dialog} close={() => setDialog(undefined)} /> : null}
		</>
	);
}
