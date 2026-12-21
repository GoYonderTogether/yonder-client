import { Button, Spinner } from "@yonder/ui-components";
import { SidePageActions } from "@yonder/ui-shell";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import {
	observeTaskBrowserState,
	readTaskBrowserState,
	type TaskBrowserAction,
	type TaskBrowserSession,
	taskBrowserCommand,
} from "../lib/task-browser.ts";
import { BrowserToolbar } from "./browser-toolbar.tsx";
import { type BrowserCooperationMode, TaskBrowserCooperation } from "./task-browser-cooperation.tsx";
import { type HelpAnswer, type HelpClip, TaskBrowserHelp } from "./task-browser-help.tsx";
import { type BrowserBounds, watchBrowserBounds } from "./webview-bounds.ts";
import "./task-browser-control.css";

const placements = new Map<string, Promise<void>>();
const ACTION_FEEDBACK_MS = 1200;
function useRecentBrowserAction(action: TaskBrowserSession["lastAction"]) {
	const [recent, setRecent] = useState<TaskBrowserAction>();
	const { action: name, occurredAtMs } = action ?? {};
	useEffect(() => {
		const remaining = occurredAtMs ? occurredAtMs + ACTION_FEEDBACK_MS - Date.now() : 0;
		if (!name || remaining <= 0) {
			setRecent(undefined);
			return;
		}
		setRecent(name);
		const timer = window.setTimeout(() => setRecent(undefined), remaining);
		return () => window.clearTimeout(timer);
	}, [name, occurredAtMs]);
	return recent;
}

function presentTaskBrowser(sessionId: string, bounds: BrowserBounds | null) {
	const before = placements.get(sessionId) ?? Promise.resolve();
	const next = before.catch(() => undefined).then(() => taskBrowserCommand("present", { sessionId, bounds }));
	placements.set(sessionId, next);
	const cleanup = () => {
		if (placements.get(sessionId) === next) placements.delete(sessionId);
	};
	void next.then(cleanup, cleanup);
	return next;
}

function useTaskBrowserPlacement(sessionId: string, slot: RefObject<HTMLDivElement | null>) {
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let disposed = false;
		let positioning = false;
		let lastBounds = "null";
		const observer = watchBrowserBounds(
			() => slot.current,
			(bounds) => {
				const next = JSON.stringify(bounds);
				if (positioning || next === lastBounds) return;
				positioning = true;
				lastBounds = next;
				void presentTaskBrowser(sessionId, bounds)
					.then(
						() => {
							if (!disposed) setFailed(false);
						},
						() => {
							if (!disposed) setFailed(true);
						},
					)
					.finally(() => {
						positioning = false;
						observer.schedule();
					});
			},
		);
		return () => {
			disposed = true;
			observer.stop();
			if (lastBounds !== "null") void presentTaskBrowser(sessionId, null).catch(() => undefined);
		};
	}, [sessionId, slot]);
	return failed;
}

export function TaskBrowserView({ initial }: { initial: TaskBrowserSession }) {
	const { t } = useTranslation();
	const notify = useAppNotice();
	const [session, setSession] = useState<TaskBrowserSession | undefined>(initial);
	const [working, setWorking] = useState(false);
	const [requestedControl, setRequestedControl] = useState<boolean>();
	const [decision, setDecision] = useState<boolean>();
	const [helpClip, setHelpClip] = useState<HelpClip>();
	const recent = useRecentBrowserAction(session?.lastAction);
	const slot = useRef<HTMLDivElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const nativeUpdates = useRef(0);
	const sessionId = initial.id;
	const placementFailed = useTaskBrowserPlacement(sessionId, slot);
	useEffect(
		() =>
			observeTaskBrowserState(({ sessions }) => {
				nativeUpdates.current++;
				setSession(sessions.find((item) => item.id === sessionId));
			}),
		[sessionId],
	);

	const pendingOrigin = session?.pendingOrigin;
	const external = session?.engine === "chrome" ? "Chrome" : session?.engine === "edge" ? "Edge" : undefined;
	const help = pendingOrigin || external ? undefined : session?.handoff;
	const status = session?.status;
	useEffect(() => {
		if (pendingOrigin || status !== "failed") setDecision(undefined);
	}, [pendingOrigin, status]);
	const control = session?.userControlled
		? requestedControl === false
			? "returning"
			: "user"
		: requestedControl === true || session?.takeover === "pending"
			? "taking-over"
			: "bot";
	const showControls = Boolean(session && !pendingOrigin && !placementFailed && !help);
	const canNavigate = !external && control === "user" && !pendingOrigin;
	const botOwned =
		!external && showControls && control === "bot" && status !== "failed" && session?.takeover !== "failed";
	const botActive = botOwned && (status === "loading" || recent !== undefined);
	const mode: BrowserCooperationMode =
		control === "taking-over"
			? "yielding"
			: control === "returning"
				? "syncing"
				: control === "user"
					? "held"
					: status === "failed" || session?.takeover === "failed"
						? "unavailable"
						: botActive
							? "acting"
							: "ready";
	const updateHelpClip = useCallback((clip: HelpClip | undefined) => {
		setHelpClip((current) => (current?.top === clip?.top && current?.bottom === clip?.bottom ? current : clip));
	}, []);
	const action = async (perform: () => Promise<void>) => {
		if (working) return;
		setWorking(true);
		try {
			await perform();
		} catch {
			notify({ key: "task-browser-action", tone: "error", text: t("nav.browserActionFailed") });
		} finally {
			setWorking(false);
		}
	};
	const decide = (origin: string, approved: boolean) =>
		action(async () => {
			await taskBrowserCommand("approve_origin", { sessionId, origin, approved });
			setDecision(approved);
		});
	const changeControl = (userControlled: boolean) =>
		action(async () => {
			setRequestedControl(userControlled);
			try {
				await taskBrowserCommand("set_control", { sessionId, userControlled });
				const version = nativeUpdates.current;
				const { sessions } = await readTaskBrowserState();
				if (nativeUpdates.current === version) setSession(sessions.find((item) => item.id === sessionId));
			} finally {
				setRequestedControl(undefined);
			}
		});
	const answerHelp = (answer: HelpAnswer, note?: string) =>
		action(async () => {
			if (!help) return;
			await taskBrowserCommand("handoff", { sessionId, requestId: help.requestId, action: answer, note });
		});
	const direction = (value: -1 | 1) => () => taskBrowserCommand("history", { sessionId, direction: value });
	return (
		<>
			<SidePageActions>
				<BrowserToolbar
					taskBrowser
					url={session?.url ?? ""}
					navigate={canNavigate ? (url) => taskBrowserCommand("navigate", { sessionId, url }) : undefined}
					back={canNavigate && session?.canGoBack ? direction(-1) : undefined}
					forward={canNavigate && session?.canGoForward ? direction(1) : undefined}
					openDefault={() => taskBrowserCommand("open_in_browser", { sessionId })}
				/>
			</SidePageActions>
			<div
				ref={stage}
				data-task-browser-view
				data-control={session && !pendingOrigin ? control : undefined}
				data-bot-owned={botOwned || undefined}
				data-bot-active={botActive || undefined}
				className="mx-[var(--spacing-2)] mb-[var(--spacing-2)] flex h-full min-h-0 flex-col"
			>
				<div
					ref={!external && status === "ready" && !pendingOrigin && (!help || helpClip) ? slot : undefined}
					data-task-browser-viewport
					data-browser-clip={help && helpClip ? `${helpClip.top}:${helpClip.bottom}` : undefined}
					className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto"
					style={help && helpClip ? helpClip : undefined}
				>
					{pendingOrigin ? (
						<div className="flex w-full flex-col items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] text-center">
							<p className="text-body font-medium">{t("nav.authorizeBrowserOrigin")}</p>
							<p
								dir="ltr"
								className="max-w-full text-caption text-[var(--color-text-secondary)] [overflow-wrap:anywhere]"
							>
								{pendingOrigin}
							</p>
							<div className="flex flex-wrap justify-center gap-[var(--spacing-2)]">
								<Button size="sm" disabled={working} onClick={() => void decide(pendingOrigin, false)}>
									{t("nav.denyBrowserOrigin")}
								</Button>
								<Button size="sm" variant="primary" disabled={working} onClick={() => void decide(pendingOrigin, true)}>
									{t("nav.authorizeBrowserOnce")}
								</Button>
							</div>
						</div>
					) : !session || placementFailed ? (
						<p role="status" className="px-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
							{t("nav.taskBrowserUnavailable")}
						</p>
					) : external && status === "ready" ? (
						<p
							role="status"
							className="px-[var(--spacing-3)] text-center text-caption text-[var(--color-text-secondary)]"
						>
							{t("nav.browserEngineOwnWindow", { name: external })}
						</p>
					) : status === "loading" ? (
						<Spinner label={t("nav.loadingWebPreview")} />
					) : status === "failed" ? (
						<p
							role="status"
							className="px-[var(--spacing-3)] text-center text-caption text-[var(--color-text-secondary)]"
						>
							{t(
								decision === undefined
									? "nav.webPreviewFailed"
									: decision
										? "nav.browserOriginAllowed"
										: "nav.browserOriginDenied",
							)}
						</p>
					) : null}
				</div>
				{help ? (
					<TaskBrowserHelp
						key={help.requestId}
						request={help}
						stage={stage}
						working={working}
						onClip={updateHelpClip}
						onAnswer={answerHelp}
					/>
				) : showControls ? (
					<TaskBrowserCooperation
						sessionId={sessionId}
						controller="Bot"
						mode={mode}
						recent={botActive ? recent : undefined}
						working={working}
						takeoverFailed={session?.takeover === "failed"}
						onChangeControl={external ? undefined : changeControl}
						onStop={() => void action(() => taskBrowserCommand("stop", { sessionId }))}
					/>
				) : null}
			</div>
		</>
	);
}
