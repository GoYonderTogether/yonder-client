import { Button, Checkbox, Disclosure, IconButton, SelectField, Spinner } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { AlertCircle, Check, ExternalLink, LoaderCircle, Puzzle, X } from "lucide-react";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { grantError } from "../../lib/local-files-errors.ts";
import {
	browserEngineIssue,
	browserName,
	browserNames,
	browserProfileIssue,
	browserSelection,
	connectTaskBrowserEngine,
	type ExternalBrowserEngine,
	installedBrowserInfo,
	readTaskBrowserEngines,
	selectTaskBrowserEngine,
	type TaskBrowserEngines,
} from "../../lib/task-browser-engines.ts";

function connectionError(error: unknown) {
	const code = error instanceof Error ? error.message : String(error);
	if (code === "browser_start_failed") return "nav.browserStartFailed";
	if (code === "browser_outdated") return "nav.browserUpgradeHint";
	return undefined;
}
type Props = {
	engine: ExternalBrowserEngine;
	close: () => void;
	viaSwitch?: "connect" | "choose";
	expectedId?: string | undefined;
	expectedName?: string | undefined;
};
export function TaskBrowserEngineDialog(props: Props) {
	return <EngineDialog key={props.engine} {...props} />;
}
function EngineDialog({ engine, close, viaSwitch, expectedId, expectedName }: Props) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [state, setState] = useState<TaskBrowserEngines>();
	const [profile, setProfile] = useState("");
	const optionsId = useId();
	const [optionsOpen, setOptionsOpen] = useState<boolean>();
	const [privateChoice, setPrivateMode] = useState<boolean>();
	const [showProgress, setShowProgress] = useState(!viaSwitch);
	useLayoutEffect(() => {
		if (!viaSwitch) return;
		const timer = setTimeout(() => setShowProgress(true), 200);
		return () => clearTimeout(timer);
	}, [viaSwitch]);
	const [storeOpened, setStoreOpened] = useState(false);
	const [expired, setExpired] = useState(false);
	const [storeFailed, setStoreFailed] = useState(false);
	const [working, setWorking] = useState(false);
	const [starting, setStarting] = useState(false);
	const [failure, setFailure] = useState<
		| "connectors.browser.disconnected"
		| "connectors.connectFailed"
		| "nav.browserEngineServiceUnknown"
		| "nav.browserStartFailed"
		| "nav.browserUpgradeHint"
	>();
	const installed = state && installedBrowserInfo(state, engine);
	const outdated =
		installed &&
		!installed.compatible &&
		(!expectedName || expectedName === browserName(engine)) &&
		!state?.profiles.some((item) => item.engine === engine);
	const issue = state && (browserEngineIssue(state) || (outdated ? "nav.browserUpgradeHint" : undefined));
	const profiles = state?.daemonRunning && !issue ? state.profiles.filter((item) => item.engine === engine) : [];
	const name = !profiles.length && expectedName ? expectedName : browserNames(engine, profiles);
	function profileLabel(item: TaskBrowserEngines["profiles"][number], index: number) {
		const brand = item.browserName || browserName(engine);
		const label = item.label && item.label !== item.id ? item.label : undefined;
		return !label ? `${brand} ${index + 1}` : brand === name ? label : `${brand} · ${label}`;
	}
	const lostAlternative = !profiles.length && expectedName && expectedName !== browserName(engine);
	const profileIssue = lostAlternative ? "nav.browserReconnectProfile" : state && browserProfileIssue(state, engine);
	const update = profileIssue === "nav.browserUpdateExtension";
	const hint = update ? "nav.browserUpdateHint" : profileIssue ? "nav.browserReconnectHint" : undefined;
	const saved = state && browserSelection(state, engine);
	const preferred = profile || saved?.id;
	const selected = preferred
		? profiles.find((item) => item.id === preferred)
		: profiles.length === 1 && !profileIssue
			? profiles[0]
			: undefined;
	const privateMode = privateChoice ?? saved?.privateMode === true;
	const expanded = optionsOpen ?? privateMode;
	const waiting = (!profiles.length || !!viaSwitch || !!profileIssue) && !issue && !working && !failure;
	// Only an explicit switch may finish setup. Never transfer that intent to a replacement profile.
	const canAutoSelect = useRef(viaSwitch === "connect" && (!expectedName || expectedName === browserName(engine)));
	const cancelled = useRef(false);
	function dismiss() {
		cancelled.current = true;
		close();
	}
	function select(browserId: string, privateMode: boolean) {
		canAutoSelect.current = false;
		setProfile(browserId);
		void perform(async () => {
			await selectTaskBrowserEngine({ engine, browserId, privateMode });
			if (!cancelled.current) dismiss();
		});
	}
	const selectOrdinary = useEffectEvent((id: string) => select(id, false));
	useLayoutEffect(() => {
		if (!waiting) return;
		let current = true;
		let busy = false;
		let confirmed = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const until = Date.now() + 120000;
		async function check() {
			if (!current || busy || cancelled.current) return;
			clearTimeout(timer);
			busy = true;
			try {
				let next = await readTaskBrowserEngines();
				if (!current || cancelled.current) return;
				if (next && (browserSelection(next, engine) || browserProfileIssue(next, engine)))
					canAutoSelect.current = false;
				if (
					viaSwitch &&
					next &&
					!next.daemonRunning &&
					!browserEngineIssue(next) &&
					installedBrowserInfo(next, engine)?.compatible !== false
				) {
					setStarting(true);
					await connectTaskBrowserEngine(engine);
					if (!current || cancelled.current) return;
					next = await readTaskBrowserEngines();
					if (!current || cancelled.current) return;
					if (!next?.daemonRunning && !(next && browserEngineIssue(next))) throw new Error("browser_start_failed");
				}
				if (!next) {
					setFailure("nav.browserEngineServiceUnknown");
					return;
				}
				// The service can answer before extension profiles have registered.
				if (
					!confirmed &&
					next.daemonRunning &&
					!browserEngineIssue(next) &&
					!browserProfileIssue(next, engine) &&
					!next.profiles.some((item) => item.engine === engine)
				) {
					confirmed = true;
					timer = setTimeout(() => void check(), 350);
					return;
				}
				confirmed = true;
				setState(next);
				if (browserSelection(next, engine) || browserProfileIssue(next, engine) || Date.now() >= until)
					canAutoSelect.current = false;
				const matches = next.profiles.filter((item) => item.engine === engine);
				if (next.daemonRunning && !browserEngineIssue(next) && matches.length) {
					// A focus event can arrive before React cleans up this effect.
					current = !!viaSwitch || !!browserProfileIssue(next, engine);
					setStoreFailed(false);
					if (
						canAutoSelect.current &&
						matches.length === 1 &&
						matches[0]?.id &&
						(!matches[0].browserName || matches[0].browserName === browserName(engine)) &&
						(!expectedId || matches[0].id === expectedId)
					)
						selectOrdinary(matches[0].id);
					canAutoSelect.current = false;
					return;
				}
				if (Date.now() >= until) setExpired(true);
				else if (next.daemonRunning && !browserEngineIssue(next))
					timer = setTimeout(() => {
						if (!document.hidden) void check();
					}, 3000);
			} catch (error) {
				if (current) setFailure(connectionError(error) ?? "nav.browserEngineServiceUnknown");
			} finally {
				if (current) setStarting(false);
				busy = false;
			}
		}
		void check();
		window.addEventListener("focus", check);
		document.addEventListener("visibilitychange", check);
		return () => {
			current = false;
			clearTimeout(timer);
			window.removeEventListener("focus", check);
			document.removeEventListener("visibilitychange", check);
		};
	}, [waiting, engine, viaSwitch, expectedId]);

	async function perform(effect: () => Promise<void>) {
		setWorking(true);
		setFailure(undefined);
		try {
			await effect();
		} catch (error) {
			setFailure(
				connectionError(error) ??
					(grantError(error) === "browser_disconnected"
						? "connectors.browser.disconnected"
						: "connectors.connectFailed"),
			);
		} finally {
			setWorking(false);
		}
	}
	const refresh = () => {
		setExpired(false);
		setState(undefined);
		setFailure(undefined);
		setStoreFailed(false);
	};
	const connect = (openStore: boolean) =>
		perform(async () => {
			setStoreFailed(false);
			try {
				await connectTaskBrowserEngine(engine, openStore, openStore && !!profiles.length && !profileIssue);
				if (openStore) {
					setExpired(false);
					setStoreOpened(true);
				}
			} catch (error) {
				if (!openStore || connectionError(error)) throw error;
				setStoreFailed(true);
			}
		});

	const ready = !failure && profiles.length > 0;
	const canOpenStore =
		!profiles.length || profiles.some((item) => !item.browserName || item.browserName === browserName(engine));
	const warning = failure || issue || storeFailed;
	const pending = storeOpened && !failure && !ready && !storeFailed && !issue && state?.daemonRunning;
	const showReady = ready && !viaSwitch && selected;
	const title = t(showReady ? "nav.browserReady" : pending ? "nav.browserWaiting" : "nav.browserLink", {
		name,
	});
	if (!showProgress && !failure && (!state || working)) return null;
	return (
		<Overlay
			open
			mode={mode}
			size="alert"
			hideTitle
			mobilePresentation="sheet"
			title={title}
			onClose={dismiss}
			closeLabel={t("app.close")}
		>
			<div className="relative flex flex-col items-center gap-[var(--spacing-4)] px-[var(--spacing-6)] pb-[var(--spacing-5)] pt-[var(--spacing-6)] text-center">
				<IconButton className="absolute! top-2 end-2" variant="ghost" aria-label={t("app.close")} onClick={dismiss}>
					<X size={18} />
				</IconButton>
				{ready && !showReady ? null : (
					<div aria-hidden className="grid size-14 place-items-center">
						{warning ? (
							<AlertCircle size={32} className="text-[var(--color-danger)]" />
						) : ready ? (
							<Check
								className="size-full rounded-full bg-[color-mix(in_srgb,var(--color-success)_12%,transparent)] p-3 text-[var(--color-success)]"
								strokeWidth={2.5}
							/>
						) : (
							<div className="grid size-full place-items-center rounded-2xl bg-[var(--color-accent-subtle)] text-[var(--color-accent-text)]">
								{pending && !expired ? (
									<LoaderCircle size={28} className="motion-safe:animate-spin" />
								) : (
									<Puzzle size={29} strokeWidth={1.8} />
								)}
							</div>
						)}
					</div>
				)}
				<div className="flex w-full flex-col gap-[var(--spacing-2)]" aria-live="polite">
					<h2 className="text-h2 font-semibold leading-tight">{title}</h2>
					{failure || storeFailed ? (
						<p role="alert" className="text-body text-balance">
							{t(failure ?? "nav.browserEngineStoreFailed", { name })}
						</p>
					) : starting || !state ? (
						<p className="text-body">{t(starting ? "nav.browserStarting" : "nav.browserChecking")}</p>
					) : issue ? (
						<p className="text-body">{t(issue, { name, version: state?.daemonVersion })}</p>
					) : ready && viaSwitch ? (
						working ? (
							<Spinner label={t("app.loading")} />
						) : (
							<p className="text-body">
								{t(hint ?? (saved || storeOpened ? "nav.browserOtherProfileHint" : "nav.browserEngineSignedIn"), {
									name,
								})}
							</p>
						)
					) : ready ? (
						<>
							{profiles.length === 1 && selected ? null : (
								<SelectField
									label={t("nav.browserEngineProfile", { name })}
									value={selected?.id ?? t("nav.browserEngineChooseProfile")}
									options={profiles.map((item, index) => ({
										value: item.id,
										label: profileLabel(item, index),
									}))}
									disabled={working}
									onChange={setProfile}
								/>
							)}
							<p className="text-body break-words text-balance text-[var(--color-text-secondary)]">
								{t(
									privateMode
										? "nav.browserEnginePrivateHint"
										: selected && profiles.length === 1
											? "nav.browserNamedProfile"
											: "nav.browserEngineSignedIn",
									{ profile: selected?.label || name },
								)}
							</p>
						</>
					) : state.daemonRunning ? (
						<p className="text-body break-words text-balance text-[var(--color-text-secondary)]">
							{t(
								hint ??
									(pending
										? expired
											? "nav.browserTimeout"
											: "nav.browserWaitingHint"
										: "nav.browserEngineConnectHint"),
								{ name },
							)}
						</p>
					) : null}
				</div>
				{issue || failure ? (
					<Button block pill variant="primary" onClick={refresh}>
						{t("app.retry")}
					</Button>
				) : ready && viaSwitch ? (
					working ? null : (
						profiles.map((item, index) => (
							<Button key={item.id} block pill onClick={() => select(item.id, false)}>
								{profileLabel(item, index)}
								{saved?.id === item.id && !saved.privateMode ? <Check size={16} aria-hidden /> : null}
							</Button>
						))
					)
				) : ready ? (
					<>
						<Button
							pill
							block
							variant="primary"
							loading={working}
							disabled={!selected || working}
							onClick={() => {
								if (selected) select(selected.id, privateMode);
							}}
						>
							{t("nav.browserAllow")}
						</Button>
						<div className="w-full text-start">
							<Disclosure
								label={t("nav.browserOptions")}
								expanded={expanded}
								controls={optionsId}
								summary={privateMode ? t("nav.browserEnginePrivate") : undefined}
								onToggle={() => setOptionsOpen(!expanded)}
							/>
							{expanded ? (
								<div id={optionsId} className="pt-[var(--spacing-2)]">
									<Checkbox
										checked={privateMode}
										disabled={working}
										onChange={(event) => setPrivateMode(event.target.checked)}
									>
										{t("nav.browserEnginePrivate")}
									</Checkbox>
								</div>
							) : null}
						</div>
					</>
				) : !state?.daemonRunning && state ? (
					<Button block pill variant="primary" loading={working} onClick={() => void connect(false)}>
						{t("nav.browserEngineConnect")}
					</Button>
				) : null}
				{canOpenStore &&
				state?.daemonRunning &&
				!issue &&
				!failure &&
				(!ready || ((viaSwitch || profileIssue) && !working)) ? (
					<Button
						block
						pill
						key={pending ? "reopen" : "install"}
						variant={ready || (pending && !expired) ? "link" : "primary"}
						loading={working}
						disabled={working}
						onClick={() => (profileIssue && !update ? refresh() : void connect(true))}
					>
						{t(
							storeFailed
								? "app.retry"
								: (profileIssue ??
										(ready ? "nav.browserOtherProfile" : pending ? "nav.browserReopen" : "nav.browserEngineStore")),
						)}
						{!profileIssue || update ? <ExternalLink size={16} aria-hidden /> : null}
					</Button>
				) : null}
			</div>
		</Overlay>
	);
}
