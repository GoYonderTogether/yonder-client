import { Button, Spinner } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	browserEngineIssue,
	connectTaskBrowserEngine,
	type ExternalBrowserEngine,
	readTaskBrowserEngines,
	selectTaskBrowserEngine,
	type TaskBrowserEngines,
} from "../../lib/task-browser-engines.ts";

const fieldStyle =
	"min-w-0 rounded-[var(--radius-control)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-body";

export function TaskBrowserEngineDialog({ engine, close }: { engine: ExternalBrowserEngine; close: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const modeName = useId();
	const [state, setState] = useState<TaskBrowserEngines>();
	const [profile, setProfile] = useState("");
	const [privateMode, setPrivateMode] = useState(true);
	const [working, setWorking] = useState(false);
	const [failed, setFailed] = useState(false);
	const name = engine === "chrome" ? "Chrome" : "Edge";
	const issue = state && browserEngineIssue(state);
	const profiles = state?.daemonRunning && !issue ? state.profiles.filter((item) => item.engine === engine) : [];
	const selected = profiles.find((item) => item.id === profile) ?? (profiles.length === 1 ? profiles[0] : undefined);
	useEffect(() => {
		let current = true;
		void readTaskBrowserEngines().then(
			(next) => {
				if (!current) return;
				if (next) setState(next);
				else setFailed(true);
			},
			() => {
				if (current) setFailed(true);
			},
		);
		return () => {
			current = false;
		};
	}, []);

	async function perform(effect: () => Promise<void>) {
		setWorking(true);
		setFailed(false);
		try {
			await effect();
		} catch {
			setFailed(true);
		} finally {
			setWorking(false);
		}
	}
	const refresh = () => readTaskBrowserEngines().then(setState);
	const connect = (openStore: boolean) =>
		perform(async () => {
			await connectTaskBrowserEngine(engine, openStore);
			await refresh();
		});

	return (
		<Overlay open mode={mode} title={t("nav.browserEngineUse", { name })} onClose={close} closeLabel={t("app.close")}>
			<div className="flex flex-col gap-[var(--spacing-4)] p-[var(--spacing-5)]">
				{!state && !failed ? (
					<Spinner label={t("app.loading")} />
				) : issue ? (
					<p className="text-body">{t(issue, { version: state?.daemonVersion })}</p>
				) : profiles.length ? (
					<>
						<p className="text-caption text-[var(--color-text-secondary)]">{t("nav.browserEngineNewSessions")}</p>
						<label className="flex min-w-0 flex-col gap-[var(--spacing-1)] text-caption">
							{t("nav.browserEngineProfile", { name })}
							<select
								className={fieldStyle}
								disabled={working}
								value={selected?.id ?? ""}
								onChange={(event) => setProfile(event.target.value)}
							>
								<option value="" disabled>
									{t("nav.browserEngineChooseProfile")}
								</option>
								{profiles.map((item) => (
									<option key={item.id} value={item.id}>
										{item.label || name}
									</option>
								))}
							</select>
						</label>
						<fieldset
							disabled={working}
							className="my-[var(--spacing-1)] flex flex-col gap-[var(--spacing-3)] text-body"
						>
							<legend className="text-caption">{t("nav.browserEngineMode")}</legend>
							<label className="flex items-center gap-[var(--spacing-2)]">
								<input type="radio" name={modeName} checked={privateMode} onChange={() => setPrivateMode(true)} />
								{t("nav.browserEnginePrivate")}
							</label>
							<label className="flex items-center gap-[var(--spacing-2)]">
								<input type="radio" name={modeName} checked={!privateMode} onChange={() => setPrivateMode(false)} />
								{t("nav.browserEngineSignedIn")}
							</label>
						</fieldset>
						<Button
							size="sm"
							variant="primary"
							disabled={!selected || working}
							onClick={() => {
								if (!selected) return;
								void perform(async () => {
									await selectTaskBrowserEngine({ engine, browserId: selected.id, privateMode });
									close();
								});
							}}
						>
							{t("nav.browserEngineUse", { name })}
						</Button>
					</>
				) : state ? (
					<>
						<p className="text-body">{t("nav.browserEngineConnectHint", { name })}</p>
						<div className="flex flex-wrap gap-[var(--spacing-2)]">
							{!state.daemonRunning ? (
								<Button size="sm" disabled={working} variant="primary" onClick={() => void connect(false)}>
									{t("nav.browserEngineConnect")}
								</Button>
							) : null}
							<Button size="sm" disabled={working} onClick={() => void connect(true)}>
								{t("nav.browserEngineStore")}
							</Button>
							<Button size="sm" disabled={working} onClick={() => void perform(refresh)}>
								{t("nav.browserEngineRefresh")}
							</Button>
						</div>
					</>
				) : null}
				{issue || (failed && !state) ? (
					<Button size="sm" disabled={working} onClick={() => void perform(refresh)}>
						{t("nav.browserEngineRefresh")}
					</Button>
				) : null}
				{failed ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("nav.browserActionFailed")}
					</p>
				) : null}
			</div>
		</Overlay>
	);
}
