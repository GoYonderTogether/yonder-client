import { recordingDuration } from "@yonder/feature-meetings";
import { createI18n, resolveLocale } from "@yonder/ui-i18n";
import { ArrowDownToLine, DoorOpen, PanelsTopLeft, Settings } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import {
	observeTrayActivity,
	sendTrayAction,
	type TrayAction,
	type TrayActivity,
	type TrayRecording,
	type TraySnapshot,
} from "../../lib/tray-bridge.ts";

/** The two actions kept in the header; opening and quitting sit in the footer. */
const headerActions = [
	["check-updates", "me.update.check", ArrowDownToLine],
	["settings", "nav.settings", Settings],
] as const;

export function TrayPanel() {
	const i18n = useMemo(() => createI18n(resolveLocale(document.documentElement.lang)), []);
	const [snapshot, setSnapshot] = useState<TraySnapshot>({ groups: [], unattributed: false });
	const [failure, setFailure] = useState(false);
	const [activityUnavailable, setActivityUnavailable] = useState(false);
	const perform = (action: TrayAction) => {
		setFailure(false);
		void sendTrayAction(action).catch(() => setFailure(true));
	};

	useEffect(() => {
		let disposed = false;
		let cleanup: (() => void) | undefined;
		const unavailable = () => {
			if (!disposed) {
				setSnapshot({ groups: [], unattributed: false });
				setActivityUnavailable(true);
			}
		};
		void observeTrayActivity((snapshot) => {
			if (!disposed) {
				setSnapshot(snapshot);
				setActivityUnavailable(false);
			}
		}, unavailable)
			.then((stop) => {
				if (disposed) stop();
				else cleanup = stop;
			})
			.catch(unavailable);

		return () => {
			disposed = true;
			cleanup?.();
		};
	}, []);

	return (
		<I18nextProvider i18n={i18n}>
			<TrayPanelView
				activity={snapshot.groups}
				unattributed={snapshot.unattributed}
				recording={snapshot.recording ?? null}
				onAction={perform}
				failure={failure}
				activityUnavailable={activityUnavailable}
			/>
		</I18nextProvider>
	);
}

export function TrayPanelView({
	activity,
	onAction,
	failure = false,
	unattributed = false,
	activityUnavailable = false,
	recording = null,
}: {
	activity: TrayActivity;
	onAction: (action: TrayAction) => void;
	failure?: boolean;
	unattributed?: boolean;
	activityUnavailable?: boolean;
	recording?: TrayRecording | null;
}) {
	const { t } = useTranslation();
	const [confirmQuit, setConfirmQuit] = useState(false);
	const cancelButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (confirmQuit) cancelButton.current?.focus();
		const handleKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (confirmQuit) setConfirmQuit(false);
			else onAction("dismiss");
		};
		const cancelQuit = () => setConfirmQuit(false);
		window.addEventListener("keydown", handleKey);
		window.addEventListener("blur", cancelQuit);
		return () => {
			window.removeEventListener("keydown", handleKey);
			window.removeEventListener("blur", cancelQuit);
		};
	}, [confirmQuit, onAction]);
	const rowButton =
		"flex min-w-0 items-center gap-2 rounded-[var(--radius-control-sm)] px-2 py-1.5 text-start text-body hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]";
	const iconButton =
		"grid size-[var(--control-sm)] shrink-0 place-items-center rounded-[var(--radius-control-sm)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]";
	return (
		<main className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-[var(--color-bg-surface)]">
			{/* One header row: the product name, then the two actions a menu-bar panel keeps one click away. */}
			<header className="flex shrink-0 items-center gap-1 px-3 pt-2 pb-1">
				<h1 className="min-w-0 flex-1 truncate text-body font-semibold">Yonder</h1>
				{headerActions.map(([action, label, Icon]) => (
					<button
						key={action}
						type="button"
						aria-label={t(label)}
						title={t(label)}
						className={iconButton}
						onClick={() => onAction(action)}
					>
						<Icon size={16} aria-hidden="true" />
					</button>
				))}
			</header>
			<p aria-live="polite" className="shrink-0 truncate px-3 text-caption text-[var(--color-danger)] empty:hidden">
				{failure ? t("tray.failure") : ""}
			</p>
			{confirmQuit ? (
				<div
					role="alertdialog"
					aria-labelledby="tray-quit-title"
					aria-describedby="tray-quit-warning"
					aria-modal="true"
					className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3"
				>
					<h2 id="tray-quit-title" className="text-body font-semibold">
						{t("tray.quitTitle")}
					</h2>
					<p id="tray-quit-warning" className="mt-2 text-caption text-[var(--color-text-secondary)]">
						{t("tray.quitWarning")}
					</p>
					<div className="mt-auto grid grid-cols-2 gap-2 pt-3">
						<button
							ref={cancelButton}
							type="button"
							className={`${rowButton} justify-center bg-[var(--color-bg-subtle)]`}
							onClick={() => setConfirmQuit(false)}
						>
							{t("app.cancel")}
						</button>
						<button
							type="button"
							className={`${rowButton} justify-center bg-[var(--color-danger-subtle)] text-[var(--color-danger)]`}
							onClick={() => onAction("quit")}
						>
							{t("tray.quit")}
						</button>
					</div>
				</div>
			) : (
				<div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] px-3 pb-2">
					{recording?.active ? (
						// The recording leads: it is what a glance at the menu bar is for. The whole card opens the
						// main window, where the recording's own controls are.
						<button
							type="button"
							data-tray-recording
							aria-label={t("tray.recording")}
							title={t("tray.open")}
							onClick={() => onAction("open-main")}
							className="my-1 flex w-full min-w-0 items-center gap-3 rounded-[var(--radius-control)] bg-[var(--color-bg-subtle)] px-3 py-2 text-start hover:bg-[var(--color-bg-subtle-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
						>
							<span
								aria-hidden="true"
								className={`size-[10px] shrink-0 rounded-[var(--radius-full)] ${recording.paused ? "bg-[var(--color-text-tertiary)]" : "bg-[var(--color-danger)]"}`}
							/>
							<div className="min-w-0">
								<output className="block text-h3 font-semibold tabular-nums">
									{recordingDuration(recording.elapsedMs)}
								</output>
								<span className="block truncate text-caption text-[var(--color-text-secondary)]">
									{t(recording.paused ? "tray.recordingPaused" : "tray.recording")}
								</span>
							</div>
						</button>
					) : null}
					<h2 className="pt-2 pb-1 text-micro font-semibold text-[var(--color-text-tertiary)]">{t("tray.title")}</h2>
					{activity.length === 0 ? (
						<p className="truncate pb-2 text-caption text-[var(--color-text-secondary)]">
							{t(activityUnavailable ? "tray.unavailable" : unattributed ? "tray.unattributed" : "tray.empty")}
						</p>
					) : (
						activity.map(({ botId, botName, entries }) => (
							<section key={botId} className="min-w-0 pb-1">
								<h3 className="truncate text-caption font-semibold text-[var(--color-text-secondary)]" title={botName}>
									{botName}
								</h3>
								<ul>
									{entries.map(({ id, conversationTitle, activity: detail }) => (
										// Title over activity: two short lines read faster than two clipped columns.
										<li key={id} className="min-w-0 py-1">
											<span className="block truncate text-body" title={conversationTitle}>
												{conversationTitle}
											</span>
											<span className="block truncate text-caption text-[var(--color-text-secondary)]" title={detail}>
												{detail}
											</span>
										</li>
									))}
								</ul>
							</section>
						))
					)}
					{unattributed && activity.length > 0 ? (
						<p className="truncate py-1 text-caption text-[var(--color-text-secondary)]">{t("tray.unattributed")}</p>
					) : null}
				</div>
			)}
			{!confirmQuit ? (
				<footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border-subtle)] px-2 py-1.5">
					<button type="button" className={rowButton} onClick={() => onAction("open-main")}>
						<PanelsTopLeft size={16} className="shrink-0" aria-hidden="true" />
						<span className="truncate">{t("tray.open")}</span>
					</button>
					<button
						type="button"
						className={`${rowButton} text-[var(--color-text-secondary)]`}
						onClick={() => setConfirmQuit(true)}
					>
						<DoorOpen size={16} className="shrink-0" aria-hidden="true" />
						<span className="truncate">{t("tray.quit")}</span>
					</button>
				</footer>
			) : null}
		</main>
	);
}
