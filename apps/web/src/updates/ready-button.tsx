import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { AlertCircle, ArrowUp, LoaderCircle, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useUpdater } from "./provider.tsx";
import { canRestart, useRestartAction } from "./restart-dialog.tsx";
import type { Updater } from "./state.ts";

export function UpdateReadyButton() {
	const updater = useUpdater();
	return updater?.platform === "desktop" ? <UpdateReadyButtonView updater={updater} /> : null;
}

export function UpdateReadyButtonView({ updater }: { updater: Updater }) {
	const { t } = useTranslation();
	const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot);
	const restart = useRestartAction(state);
	if (updater.platform !== "desktop" || state.notice) return null;
	if (state.status === "downloading") {
		const percent = state.progress;
		const label = percent === undefined ? t("me.update.downloading") : t("me.update.progress", { percent });
		return (
			<div className="flex size-11 items-center justify-center" title={label}>
				<div
					role="progressbar"
					aria-label={label}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={percent}
					className="relative flex size-[var(--control-sm)] items-center justify-center rounded-full bg-[var(--color-update-download-bg)] text-micro font-medium text-[var(--color-update-download-fg)]"
				>
					{percent === undefined ? (
						<LoaderCircle size={ICON_SIZE.md} className="motion-safe:animate-spin" aria-hidden="true" />
					) : (
						<>
							<svg viewBox="0 0 32 32" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
								<circle cx="16" cy="16" r="15" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.15" />
								<circle
									cx="16"
									cy="16"
									r="15"
									fill="none"
									stroke="currentColor"
									strokeWidth="2"
									pathLength="100"
									strokeDasharray={`${percent} 100`}
								/>
							</svg>
							<span>{percent}%</span>
						</>
					)}
				</div>
			</div>
		);
	}
	if (restart.busy || (state.status === "error" && state.error !== "install")) {
		const label = t(restart.busy ? "me.update.installing" : `me.update.${state.error}Failed`);
		return (
			<div role="status" title={label} className="flex size-11 items-center justify-center text-[var(--color-accent)]">
				{restart.busy ? (
					<LoaderCircle size={ICON_SIZE.md} className="motion-safe:animate-spin" aria-hidden="true" />
				) : (
					<AlertCircle size={ICON_SIZE.md} className="text-[var(--color-danger)]" aria-hidden="true" />
				)}
				<span className="sr-only">{label}</span>
			</div>
		);
	}
	if (!canRestart(state)) return null;
	const Icon = restart.waiting ? X : restart.failed ? AlertCircle : ArrowUp;
	const label = restart.message
		? `${restart.message} · ${restart.action}`
		: `${t("me.update.ready", { version: state.version })} · ${t("me.update.restart")}`;
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			className="group flex size-11 items-center justify-center rounded-full text-[var(--color-text-inverse)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
			onClick={restart.run}
		>
			<span className="flex size-[var(--control-sm)] items-center justify-center rounded-full bg-[var(--color-accent)] group-hover:bg-[var(--color-accent-hover)]">
				<Icon size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
			</span>
		</button>
	);
}
