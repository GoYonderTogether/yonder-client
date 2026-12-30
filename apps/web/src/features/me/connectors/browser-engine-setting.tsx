import type { ConnectorInstance } from "@yonder/protocol";
import { ListRow, Switch } from "@yonder/ui-components";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { onLocalFilesChanged } from "../../../lib/local-files.ts";
import { ProviderLink } from "../../../lib/provider-link.tsx";
import {
	browserEngineIssue,
	browserName,
	browserNames,
	browserProfileIssue,
	browserSelection,
	type ExternalBrowserEngine,
	engineReady,
	installedBrowserInfo,
	readTaskBrowserEngines,
	selectTaskBrowserEngine,
	type TaskBrowserEngines,
} from "../../../lib/task-browser-engines.ts";
import { TaskBrowserEngineDialog } from "../../shared/task-browser-engine-dialog.tsx";

const engines = ["chrome", "edge"] as const;

const download = {
	chrome: "https://www.google.com/chrome/",
	edge: "https://www.microsoft.com/edge/download",
};

function useEngines(enabled: boolean, grant?: ConnectorInstance) {
	const retry = useRef<() => void>(undefined);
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
							? { ...previous.value, cliStatus: "unavailable", daemonRunning: false, profiles: [] }
							: null),
				}));
		}
		const refresh = () => void read(true);
		retry.current = refresh;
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
			retry.current = undefined;
			revision++;
			clearTimeout(timer);
			unsubscribe();
			window.removeEventListener("focus", refresh);
		};
	}, [receipt, scope, connectionId]);
	return {
		state: enabled && state?.scope === scope ? state?.value : undefined,
		retry: () => {
			retry.current?.();
		},
	};
}

export function useBrowserReady(enabled: boolean, grant?: ConnectorInstance) {
	const { state } = useEngines(enabled, grant);
	if (state === undefined) return undefined;
	return !!state && engines.some((id) => engineReady(state, id));
}

export function BrowserEngineSetting({ grant }: { grant?: ConnectorInstance }) {
	const { t } = useTranslation();
	const { state, retry } = useEngines(true, grant);
	const [dialog, setDialog] = useState<{
		engine: ExternalBrowserEngine;
		viaSwitch: "connect" | "choose";
		expectedId?: string | undefined;
		expectedName?: string | undefined;
	}>();
	const [failed, setFailed] = useState<ExternalBrowserEngine>();

	const serviceIssue = state === null ? "nav.browserEngineServiceUnknown" : state && browserEngineIssue(state);
	const visibleEngines = state
		? engines.filter(
				(id) =>
					browserSelection(state, id) ||
					installedBrowserInfo(state, id)?.compatible === false ||
					(!serviceIssue &&
						(state.installedBrowsers === undefined ||
							installedBrowserInfo(state, id) ||
							browserProfileIssue(state, id) ||
							state.profiles.some((item) => item.engine === id))),
			)
		: [];
	return (
		<>
			{state === undefined ? (
				<ListRow disabled title={t("nav.browserChecking")} />
			) : serviceIssue ? (
				<ListRow
					wrapTitle
					title={t(serviceIssue, { version: state?.daemonVersion })}
					onClick={retry}
					trailing={<span className="text-[var(--color-accent-text)]">{t("app.retry")}</span>}
				/>
			) : visibleEngines.length === 0 ? (
				<ListRow
					disabled
					wrapTitle
					title={t("nav.browserNoCompatible")}
					subtitle={t("nav.browserInstallHint")}
					endAction={
						<div className="flex flex-col gap-1 text-caption">
							{engines.map((id) => (
								<ProviderLink key={id} href={download[id]}>
									{t("nav.browserDownload", { name: browserName(id) })}
								</ProviderLink>
							))}
						</div>
					}
				/>
			) : null}
			{state &&
				visibleEngines.map((id) => {
					const connected = engineReady(state, id);
					const saved = browserSelection(state, id);
					const installed = installedBrowserInfo(state, id);
					const profiles = state.profiles.filter((item) => item.engine === id);
					const outdated = installed && !installed.compatible && !profiles.length && !saved?.id?.includes(":");
					const current = saved
						? connected
							? profiles.find((item) => item.id === saved.id)
							: undefined
						: profiles.length === 1
							? profiles[0]
							: undefined;
					const savedBrand = saved?.id?.includes(":") ? saved.id.split(":")[0] : undefined;
					const name = current?.browserName || savedBrand || (saved ? browserName(id) : browserNames(id, profiles));
					const label = current?.label && current.label !== current.id ? current.label : undefined;
					const issue = browserProfileIssue(state, id);
					const choose = () => setDialog({ engine: id, viaSwitch: "choose", expectedName: name });
					function toggle(next: boolean) {
						setFailed(undefined);
						if (!next) {
							void selectTaskBrowserEngine({ engine: id, disconnect: true }).catch(() => setFailed(id));
							return;
						}
						// The cached label identifies the user's choice. Only a fresh lookup may connect it.
						setDialog({
							engine: id,
							viaSwitch: profiles.length > 1 ? "choose" : "connect",
							expectedId: current?.id,
							expectedName: name,
						});
					}
					return (
						<ListRow
							key={id}
							title={name}
							subtitle={
								failed === id
									? t("connectors.connectFailed")
									: outdated
										? t("nav.browserOutdated", { name, version: installed.version })
										: saved && !connected
											? t("connectors.browser.disconnected", { name })
											: label
							}
							disabled={Boolean(serviceIssue || outdated)}
							onClick={outdated ? undefined : saved || issue || label ? choose : () => toggle(true)}
							trailing={
								outdated || serviceIssue ? null : issue || saved || label ? (
									<span className="text-caption text-[var(--color-accent-text)]">
										{t(issue || "nav.browserSwitchProfile")}
									</span>
								) : null
							}
							endAction={
								<>
									{outdated ? (
										<span className="text-caption">
											<ProviderLink href={download[id]}>{t("nav.browserUpgrade", { name })}</ProviderLink>
										</span>
									) : null}
									{!outdated || saved ? (
										<Switch aria-label={name} checked={!!saved} onChange={(event) => toggle(event.target.checked)} />
									) : null}
								</>
							}
						/>
					);
				})}
			{dialog ? <TaskBrowserEngineDialog {...dialog} close={() => setDialog(undefined)} /> : null}
		</>
	);
}
