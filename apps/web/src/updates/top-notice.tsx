import { Spinner } from "@yonder/ui-components";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useTopNoticeTarget } from "../features/shared/notice.tsx";
import { BUILD_VERSION } from "../lib/config.ts";
import { useForeground } from "../lib/foreground.ts";
import { browserBeta, releasePath } from "./channel-path.ts";
import { type DeviceUpdateGuard as Guard, registerDeviceUpdateGuard } from "./device-update-runtime.ts";
import { useOfferedUpdate, useUpdater, useUpdateSettings } from "./provider.tsx";
import { canRestart, useRestartAction, useRestartDialog } from "./restart-dialog.tsx";
import type { Updater, UpdateState } from "./state.ts";
import type { UpdateOffer } from "./update-offer.ts";
import "./top-notice.css";

const IDLE: UpdateState = { status: "idle" };
const readIdle = () => IDLE;
const subscribeIdle = () => () => {};

async function openTestFlight(url: string) {
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke<void>("plugin:opener|open_url", { url });
}

export const UpdateGuardContext = createContext<Guard | null>(null);

export function ReleaseUpdateCard() {
	const guard = useContext(UpdateGuardContext);
	const context = useOfferedUpdate();
	const { t } = useTranslation();
	const [checking, setChecking] = useState(false);
	const [failed, setFailed] = useState(false);
	const selection = context?.selection;
	const status =
		checking || (context?.enabled && !selection)
			? "checking"
			: failed || selection?.failed
				? "checkFailed"
				: selection?.upToDate
					? "currentDevice"
					: !context?.enabled
						? "notChecked"
						: "noDeviceUpdate";
	async function refresh() {
		setChecking(true);
		try {
			await context?.refresh();
			setFailed(false);
		} catch {
			setFailed(true);
		} finally {
			setChecking(false);
		}
	}
	if (guard && selection?.offer) return <OfferSurface guard={guard} inline />;
	return (
		<div className="release-update-card update-top-notice">
			<div className="update-top-notice__version">
				<h2>{t("me.update.deviceTitle")}</h2>
				<small role="status">{t(`me.update.${status}`)}</small>
			</div>
			{context?.enabled && status !== "checking" && status !== "currentDevice" ? (
				<button type="button" className="update-top-notice__later" onClick={() => void refresh()}>
					{t("me.update.check")}
				</button>
			) : null}
		</div>
	);
}

export function UpdateTopNotice(guard: Guard) {
	const channel = useUpdateSettings()?.state.data?.channel;
	const latest = useRef(guard);
	latest.current = guard;
	useEffect(() => registerDeviceUpdateGuard(() => latest.current), []);
	const returnToStable = channel === "stable" && browserBeta(window.location.pathname);
	useEffect(() => {
		if (!returnToStable) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout>;
		async function leave() {
			if (cancelled) return;
			const blocked = () => latest.current.recording || latest.current.busy();
			const ready = !blocked() && (await latest.current.persist().catch(() => false));
			if (cancelled) return;
			if (ready && !blocked()) window.location.replace(releasePath("stable", window.location));
			else timer = setTimeout(() => void leave(), 1000);
		}
		void leave();
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [returnToStable]);
	const updater = useUpdater();
	const snapshot = useSyncExternalStore(
		updater?.subscribe ?? subscribeIdle,
		updater?.getSnapshot ?? readIdle,
		readIdle,
	);
	const restartDialog = useRestartDialog(snapshot, latest);
	return restartDialog ?? <OfferSurface guard={guard} inline={false} />;
}

function OfferSurface({ guard, inline }: { guard: Guard; inline: boolean }) {
	const target = useTopNoticeTarget();
	const context = useOfferedUpdate();
	const updater = useUpdater();
	const { t } = useTranslation();
	const offer = inline ? context?.selection?.offer : context?.offer;
	const snapshot = useSyncExternalStore(
		updater?.subscribe ?? subscribeIdle,
		updater?.getSnapshot ?? readIdle,
		readIdle,
	);
	const attempted = useRef<UpdateOffer | undefined>(undefined);
	const native = offer?.platform === "macos" || offer?.platform === "windows" || offer?.platform === "android";

	useEffect(() => {
		if (inline || !native || !offer || !updater || attempted.current === offer) return;
		if (snapshot.status === "checking" || snapshot.status === "downloading" || snapshot.status === "installing") return;
		attempted.current = offer;
		if (
			snapshot.version === offer.version &&
			(snapshot.status === "installerOpened" || (snapshot.notice && snapshot.status === "ready"))
		)
			return;
		void updater.check(offer.version);
	}, [inline, native, offer, updater, snapshot]);

	const staged = canRestart(snapshot) || snapshot.status === "installing";
	if (!context || !offer) return null;
	if (native && (!updater || (snapshot.version === offer.version && snapshot.status === "installerOpened")))
		return inline ? (
			<div className="release-update-card" role="status">
				{t(updater ? "me.update.installerOpened" : "me.update.noDeviceUpdate")}
			</div>
		) : null;
	const ready = snapshot.version === offer.version && staged;
	const webChannel = browserBeta(window.location.pathname) ? "beta" : "stable";
	const action = native
		? ready
			? offer.platform === "android"
				? "androidInstall"
				: "noticeRestart"
			: offer.platform === "android"
				? "noticeDownload"
				: "noticeStage"
		: offer.platform === "web"
			? offer.channel === webChannel
				? "noticeReload"
				: offer.channel === "beta"
					? "noticeBeta"
					: "noticeStable"
			: "noticeTestFlight";
	const notice = (
		<TopNotice
			inline={inline}
			key={offer.id}
			snapshot={snapshot}
			offer={offer}
			guard={guard}
			action={action}
			dismiss={context.dismiss}
			acknowledge={context.acknowledge}
			updater={native ? updater : null}
		/>
	);
	return inline ? notice : target ? createPortal(notice, target) : null;
}

function TopNotice({
	inline,
	snapshot,
	offer,
	guard,
	action,
	acknowledge,
	dismiss,
	updater,
}: {
	inline: boolean;
	snapshot: UpdateState;
	offer: UpdateOffer;
	guard: Guard;
	action:
		| "noticeRestart"
		| "androidInstall"
		| "noticeDownload"
		| "noticeStage"
		| "noticeReload"
		| "noticeBeta"
		| "noticeStable"
		| "noticeTestFlight";
	acknowledge: (offer: UpdateOffer) => void;
	dismiss: (id: string) => void;
	updater: Updater | null;
}) {
	const { t } = useTranslation();
	const refresh = useOfferedUpdate()?.refresh;
	const focused = useForeground();
	const latest = useRef(guard);
	latest.current = guard;
	const mounted = useRef(false);
	const inFlight = useRef(false);
	const element = useRef<HTMLElement>(null);
	const start = useRef<{ pointer: number; x: number; y: number } | undefined>(undefined);
	const [working, setWorking] = useState(false);
	const restart = useRestartAction(snapshot);
	const restarting = action === "noticeRestart";
	const desktop = offer.platform === "macos" || offer.platform === "windows";
	const title = inline
		? t(desktop ? "me.update.desktopTitle" : offer.platform === "web" ? "me.update.webTitle" : "me.update.phoneTitle")
		: t("me.update.notice");
	const blocked = (current: Guard) => (desktop ? current.shortVoice : current.recording) || current.busy();

	useLayoutEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	useEffect(() => {
		if (inline || !focused || guard.recording || offer.platform !== "android") return;
		const paint = requestAnimationFrame(() => {
			const notice = element.current;
			const box = notice?.getBoundingClientRect();
			if (
				box &&
				notice?.contains(document.elementFromPoint?.(box.left + box.width / 2, box.top + box.height / 2) ?? null)
			)
				acknowledge(offer);
		});
		return () => cancelAnimationFrame(paint);
	}, [inline, focused, offer, acknowledge, guard.recording]);

	useEffect(() => {
		if (inline) return;
		const up = (event: PointerEvent) => {
			const point = start.current;
			if (!point || event.pointerId !== point.pointer) return;
			start.current = undefined;
			const dy = point.y - event.clientY;
			if (!inFlight.current && !restart.busy && !restart.waiting && dy > 24 && Math.abs(point.x - event.clientX) < dy)
				dismiss(offer.id);
		};
		const cancel = () => {
			start.current = undefined;
		};
		document.addEventListener("pointerup", up);
		document.addEventListener("pointercancel", cancel);
		return () => {
			document.removeEventListener("pointerup", up);
			document.removeEventListener("pointercancel", cancel);
		};
	}, [inline, dismiss, offer.id, restart.busy, restart.waiting]);

	async function update() {
		if (inFlight.current || blocked(latest.current)) return;
		inFlight.current = true;
		setWorking(true);
		try {
			if (updater && !(await updater.prepare(offer.version))) return;
			if (desktop) return;
			if (!mounted.current || blocked(latest.current)) return;
			if (offer.platform === "web") {
				if (!(await latest.current.persist()) || !mounted.current || blocked(latest.current)) return;
				// A reload may still reach this build. Only “Later” persistently dismisses its offer.
				const channel = offer.channel === "beta" ? "beta" : "stable";
				if (browserBeta(window.location.pathname) === (channel === "beta")) window.location.reload();
				else window.location.assign(releasePath(channel, window.location));
			} else if (offer.platform === "ios" && offer.url) {
				if (offer.channel === "testflight-public") {
					const current = await refresh?.();
					if (
						!mounted.current ||
						blocked(latest.current) ||
						current?.channel !== offer.channel ||
						current.id !== offer.id ||
						current.build !== offer.build ||
						current.version !== offer.version ||
						current.url !== offer.url
					)
						return;
				}
				await openTestFlight(offer.url);
				if (mounted.current) dismiss(offer.id);
			} else if (offer.platform === "android") {
				await updater?.install(offer.version);
			}
		} catch {
			// Leave the same action available for retry, without dismissing or reloading.
		} finally {
			inFlight.current = false;
			if (mounted.current) setWorking(false);
		}
	}

	return (
		<aside
			className={inline ? "update-top-notice release-update-card" : "update-top-notice app-notice-surface"}
			data-waiting={(restarting && restart.waiting) || undefined}
			ref={element}
			aria-label={title}
			onPointerDown={(event) => {
				if (inline || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
				start.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
				event.preventDefault();
			}}
		>
			<div className="update-top-notice__version">
				<h2 aria-live="polite">{(restarting && restart.message) || title}</h2>
				<small>{inline ? offer.version : `${BUILD_VERSION} → ${offer.version}`}</small>
			</div>
			{restarting && restart.busy ? (
				<Spinner size="sm" />
			) : (
				<div className="update-top-notice__actions">
					<button
						type="button"
						className="update-top-notice__primary"
						disabled={working || (!restarting && blocked(guard))}
						onClick={() => {
							if (restarting) restart.run();
							else void update();
						}}
					>
						{(restarting && restart.action) || t(`me.update.${action}`)}
					</button>
					{!inline && !(restarting && restart.waiting) ? (
						<button
							type="button"
							className="update-top-notice__later"
							disabled={working}
							onClick={() => dismiss(offer.id)}
						>
							{t("me.update.noticeLater")}
						</button>
					) : null}
				</div>
			)}
		</aside>
	);
}
