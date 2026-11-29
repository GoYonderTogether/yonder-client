// Adapted from Tencent BrowserSkill ext-v0.4.2 ControlOverlay.tsx (MIT).
// Attribution and license: /licenses/BrowserSkill.txt
import { Logo } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Clock3, Hand, MousePointer2, Pause, Play, RefreshCw, Square, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TaskBrowserAction } from "../lib/task-browser.ts";
import "./task-browser-cooperation.css";

const MODES = {
	ready: { icon: MousePointer2, label: "nav.browserCooperationReady", hint: "nav.browserCooperationCanHold" },
	acting: { icon: MousePointer2, label: "nav.browserCooperationActing", hint: "nav.browserCooperationCanHold" },
	held: { icon: Hand, label: "nav.userBrowserControl", hint: "nav.browserCooperationCanResume" },
	yielding: { icon: Clock3, label: "nav.takingOverBrowser", hint: "nav.browserCooperationYieldingHint" },
	syncing: { icon: RefreshCw, label: "nav.returningBrowserControl", hint: "nav.browserCooperationSyncingHint" },
	unavailable: {
		icon: TriangleAlert,
		label: "nav.browserCooperationUnavailable",
		hint: "nav.browserCooperationStopped",
	},
} as const;

export type BrowserCooperationMode = keyof typeof MODES;

const ACTION_LABELS = {
	click: "nav.browserActionClick",
	fill: "nav.browserActionFill",
	select: "nav.browserActionSelect",
	hover: "nav.browserActionHover",
	scroll: "nav.browserActionScroll",
	press: "nav.browserActionPress",
} as const satisfies Record<TaskBrowserAction, string>;

export function TaskBrowserCooperation({
	sessionId,
	controller,
	mode,
	recent,
	working,
	takeoverFailed,
	onChangeControl,
	onStop,
}: {
	sessionId: string;
	controller: string;
	mode: BrowserCooperationMode;
	recent: TaskBrowserAction | undefined;
	working: boolean;
	takeoverFailed: boolean;
	onChangeControl?: ((takeOver: boolean) => void) | undefined;
	onStop: () => void;
}) {
	const { t } = useTranslation();
	const current = MODES[mode];
	const resuming = mode === "held" || mode === "syncing";
	const actionLabel = t(resuming ? "nav.browserCooperationResume" : "nav.browserCooperationHold", { name: controller });
	const ActionIcon = resuming ? Play : Pause;
	const label = t("nav.browserCooperation");
	return (
		<div className="task-browser-cooperation-region">
			<div
				className="task-browser-cooperation"
				data-task-browser-control
				data-mode={mode}
				role="toolbar"
				aria-label={label}
			>
				<div className="task-browser-cooperation-details">
					<div className="task-browser-cooperation-header">
						<span className="task-browser-cooperation-brand">
							<Logo size={ICON_SIZE.sm} />
							<span className="task-browser-controller-color" aria-hidden="true" />
							<bdi className="task-browser-controller-name" title={controller}>
								{controller}
							</bdi>
						</span>
						<span className="task-browser-cooperation-badge">{label}</span>
					</div>
					<dl className="task-browser-controller-details">
						<div>
							<dt>{t("nav.browserCooperationSession")}</dt>
							<dd>
								<bdi>{sessionId}</bdi>
							</dd>
						</div>
					</dl>
					<div className="task-browser-cooperation-body">
						<span className="task-browser-cooperation-icon" aria-hidden="true">
							<current.icon size={ICON_SIZE.md} />
						</span>
						<div className="task-browser-cooperation-copy" role="status">
							<div className="task-browser-cooperation-status">
								<span className="task-browser-cooperation-dot" aria-hidden="true" />
								<span>{t(takeoverFailed ? "nav.browserTakeoverFailed" : current.label)}</span>
							</div>
							<span className="task-browser-cooperation-hint" data-task-browser-feedback={recent}>
								{t(recent ? ACTION_LABELS[recent] : onChangeControl ? current.hint : "nav.browserEngineUseOwnControls")}
							</span>
						</div>
					</div>
				</div>
				<div className="task-browser-cooperation-actions">
					{onChangeControl ? (
						<button
							className="task-browser-cooperation-primary"
							type="button"
							disabled={working || mode === "yielding" || mode === "syncing"}
							onClick={() => onChangeControl(!resuming)}
						>
							<ActionIcon size={ICON_SIZE.sm} aria-hidden="true" />
							<span className="task-browser-controller-action" title={actionLabel}>
								{actionLabel}
							</span>
						</button>
					) : null}
					<button className="task-browser-cooperation-stop" type="button" disabled={working} onClick={onStop}>
						<Square size={ICON_SIZE.sm} aria-hidden="true" />
						{t("nav.browserCooperationStop")}
					</button>
				</div>
			</div>
		</div>
	);
}
