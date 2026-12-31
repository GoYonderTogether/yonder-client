import { Avatar, Button } from "@yonder/ui-components";
import { createI18n, resolveLocale } from "@yonder/ui-i18n";
import { Power, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { recordingDuration } from "../../features/meetings/index.ts";
import {
	observeTrayActivity,
	sendTrayAction,
	type TrayAction,
	type TrayActivity,
	type TrayRecording,
	type TraySnapshot,
} from "../../lib/tray-bridge.ts";
import { useMediaQuery } from "../use-media-query.ts";
import "./panel.css";

/** The two confirmations the panel can show in place of its content (FLOATING-LAYER 7.3). */
type Confirm = "quit" | "end";

export function TrayPanel() {
	// The native shell resizes a single, non-resizable WebView for the two tray targets.
	const compact = useMediaQuery("(max-height: 160px)");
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
				key={compact ? "menu" : "tasks"}
				compact={compact}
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
	compact = false,
	activity,
	onAction,
	failure = false,
	unattributed = false,
	activityUnavailable = false,
	recording = null,
}: {
	compact?: boolean;
	activity: TrayActivity;
	onAction: (action: TrayAction) => void;
	failure?: boolean;
	unattributed?: boolean;
	activityUnavailable?: boolean;
	recording?: TrayRecording | null;
}) {
	const { t } = useTranslation();
	const [confirm, setConfirm] = useState<Confirm | null>(null);
	const cancelButton = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (confirm) cancelButton.current?.focus();
		const handleKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (confirm) setConfirm(null);
			else onAction("dismiss");
		};
		const cancelConfirm = () => setConfirm(null);
		window.addEventListener("keydown", handleKey);
		window.addEventListener("blur", cancelConfirm);
		return () => {
			window.removeEventListener("keydown", handleKey);
			window.removeEventListener("blur", cancelConfirm);
		};
	}, [confirm, onAction]);
	// A card of the panel: no separator lines, the fill and the larger radius do the layering (7.2).
	const card = "rounded-[var(--radius-card)] bg-[var(--color-bg-subtle)]";
	const confirmView =
		confirm === null ? null : (
			<div
				role="alertdialog"
				aria-labelledby="tray-confirm-title"
				aria-describedby="tray-confirm-body"
				aria-modal="true"
				className={
					compact
						? "flex h-full flex-col justify-between px-1"
						: "flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3"
				}
			>
				<h2 id="tray-confirm-title" className={compact ? "sr-only" : "text-body font-semibold"}>
					{t(confirm === "quit" ? "tray.quitTitle" : "meetingRecorder.confirmEndTitle")}
				</h2>
				<p
					id="tray-confirm-body"
					className={compact ? "text-balance text-micro" : "mt-2 text-caption text-[var(--color-text-secondary)]"}
				>
					{confirm === "quit" ? t("tray.quitWarning") : recordingDuration(recording?.elapsedMs ?? 0)}
				</p>
				<div className={compact ? "flex gap-1" : "mt-auto grid grid-cols-2 gap-2 pt-3"}>
					<Button ref={cancelButton} size={compact ? "sm" : "md"} pill block onClick={() => setConfirm(null)}>
						{t(confirm === "quit" ? "app.cancel" : "meetingRecorder.continue")}
					</Button>
					<Button
						pill
						block
						size={compact ? "sm" : "md"}
						className={compact ? "px-1" : undefined}
						variant={confirm === "quit" ? "danger" : "destructive"}
						onClick={() => {
							const action = confirm === "quit" ? "quit" : "recording-stop";
							setConfirm(null);
							onAction(action);
						}}
					>
						{t(compact ? "tray.confirmQuit" : confirm === "quit" ? "tray.quit" : "meetingRecorder.stop")}
					</Button>
				</div>
			</div>
		);
	if (compact) {
		const row = "min-h-0 flex-1 justify-start gap-2 px-2.5 text-caption";
		return (
			<main data-tray-menu className="flex h-full flex-col gap-0.5 p-1.5">
				{failure && (
					<p role="alert" className="truncate px-2 text-micro text-[var(--color-danger)]">
						{t("tray.failure")}
					</p>
				)}
				{confirmView ?? (
					<>
						<Button variant="ghost" className={row} onClick={() => onAction("check-updates")}>
							<RefreshCw aria-hidden size={16} />
							{t("me.update.check")}
						</Button>
						<Button variant="ghost" className={row} onClick={() => setConfirm("quit")}>
							<Power aria-hidden size={16} />
							{t("tray.quitApp")}
						</Button>
					</>
				)}
			</main>
		);
	}
	return (
		<main className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-[var(--color-bg-surface)]">
			<header className="flex shrink-0 items-center px-3 pt-2 pb-1">
				<h1 className="min-w-0 flex-1 truncate text-body font-semibold">{t("app.name")}</h1>
			</header>
			<p aria-live="polite" className="shrink-0 truncate px-3 text-caption text-[var(--color-danger)] empty:hidden">
				{failure ? t("tray.failure") : ""}
			</p>
			{confirmView ?? (
				<div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] px-3 pb-2">
					{recording ? (
						<section data-tray-recording className={`${card} px-3 py-2`}>
							{recording.active ? (
								<>
									<div className="flex min-w-0 items-center gap-2">
										<span
											aria-hidden="true"
											className={`size-[var(--spacing-2)] shrink-0 rounded-[var(--radius-full)] ${recording.paused ? "bg-[var(--color-text-tertiary)]" : "bg-[var(--color-danger)]"}`}
										/>
										<output className="block text-h3 font-semibold tabular-nums">
											{recordingDuration(recording.elapsedMs)}
										</output>
									</div>
									<p className="mt-1 truncate text-caption text-[var(--color-text-secondary)]">
										{t(recording.paused ? "meetingRecorder.paused" : "meetingRecorder.recording")}
									</p>
								</>
							) : (
								<p className="truncate text-body font-semibold">{t("meetingRecorder.name")}</p>
							)}
							<div className={`mt-2 gap-2 ${recording.active ? "grid grid-cols-2" : "flex"}`}>
								{!recording.active ? (
									<Button pill block disabled={!recording.canStart} onClick={() => onAction("recording-start")}>
										{t("meetingRecorder.start")}
									</Button>
								) : (
									<>
										<Button
											pill
											block
											disabled={!recording.canPause}
											onClick={() => onAction(recording.paused ? "recording-resume" : "recording-pause")}
										>
											{t(recording.paused ? "meetingRecorder.resume" : "meetingRecorder.pause")}
										</Button>
										<Button pill block onClick={() => setConfirm("end")}>
											{t("meetingRecorder.stop")}
										</Button>
									</>
								)}
							</div>
						</section>
					) : null}
					<h2 className="pt-2 pb-1 text-micro font-semibold text-[var(--color-text-tertiary)]">{t("tray.title")}</h2>
					{activity.length === 0 ? (
						<p className="truncate pb-2 text-caption text-[var(--color-text-secondary)]">
							{t(activityUnavailable ? "tray.unavailable" : unattributed ? "tray.unattributed" : "tray.empty")}
						</p>
					) : (
						<ul className="flex flex-col gap-1">
							{activity.flatMap(({ botId, botName, botAvatarUrl, entries }) =>
								entries.map(({ id, conversationTitle, activity: detail }) => (
									// One row per task: the Bot's avatar takes the place of a group heading.
									<li key={`${botId}:${id}`} className={`${card} flex min-w-0 items-center gap-2 px-2 py-1.5`}>
										<Avatar name={botName} src={botAvatarUrl} size={24} />
										<span className="min-w-0 flex-1 truncate text-body" title={conversationTitle}>
											{conversationTitle}
										</span>
										<span
											className="min-w-0 flex-[0.8] truncate text-caption text-[var(--color-text-secondary)]"
											title={detail}
										>
											{detail}
										</span>
									</li>
								)),
							)}
						</ul>
					)}
					{unattributed && activity.length > 0 ? (
						<p className="truncate py-1 text-caption text-[var(--color-text-secondary)]">{t("tray.unattributed")}</p>
					) : null}
				</div>
			)}
			{confirm === null ? (
				<footer className="flex shrink-0 items-center gap-1 px-3 pt-1 pb-2">
					<Button pill variant="primary" className="flex-1" onClick={() => onAction("open-main")}>
						{t("tray.openMain")}
					</Button>
					<Button
						pill
						variant="ghost"
						className="shrink-0 text-[var(--color-text-secondary)]"
						onClick={() => setConfirm("quit")}
					>
						{t("tray.quit")}
					</Button>
				</footer>
			) : null}
		</main>
	);
}
