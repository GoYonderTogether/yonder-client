import { isSettingId, type LocalConfirmRequestPayload, SETTINGS_CATALOG, type ServerEvent } from "@yonder/protocol";
import { Badge, Button, InlineError } from "@yonder/ui-components";
import { useApi, useData } from "@yonder/ui-data";
import { Overlay } from "@yonder/ui-shell";
import { LockKeyhole, Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { invokeLocalFiles, localFilesSupported, useLocalFilesContext } from "../lib/local-files.ts";
import { settingPath } from "../pages/setting-action.tsx";
import { BrowserPermission } from "./browser-permission.tsx";

function resolveSettingTarget(settingId: string | undefined): { route: string; connectorId?: string } {
	if (settingId && isSettingId(settingId)) {
		const spec = SETTINGS_CATALOG[settingId];
		const route = settingPath(settingId);
		if (route) {
			return {
				route,
				...("connectorId" in spec && typeof spec.connectorId === "string" ? { connectorId: spec.connectorId } : {}),
			};
		}
		if (settingId === "theme" || settingId === "language" || settingId === "desktop-close") {
			return { route: "/me/general" };
		}
		if (settingId === "notification-preview" || settingId === "notification-sound") {
			return { route: "/me/notifications" };
		}
	}
	return { route: "/me/devices" };
}

/**
 * Desktop-only global confirmation overlay triggered when a verified same-host Web tab requests
 * a local desktop confirmation (`local_confirm.requested`). Requests are queued by `handoffId`
 * so a new arrival never overwrites or loses the active confirmation, and expired requests cannot
 * be approved.
 */
export function LocalConfirmOverlay() {
	if (!localFilesSupported()) return null;
	return <DesktopLocalConfirmOverlay />;
}

function DesktopLocalConfirmOverlay() {
	const { t } = useTranslation();
	const { realtime } = useData();
	const api = useApi();
	const context = useLocalFilesContext();
	const navigate = useNavigate();
	const [queue, setQueue] = useState<LocalConfirmRequestPayload[]>([]);
	const [phase, setPhase] = useState<"idle" | "confirming" | "denying" | "changed" | "error">("idle");
	const [now, setNow] = useState(() => Date.now());
	const activeHandoffRef = useRef<string | null>(null);

	const pending = queue[0] ?? null;
	activeHandoffRef.current = pending?.handoffId ?? null;

	const dismissHandoff = (handoffId: string) => {
		setQueue((current) => current.filter((item) => item.handoffId !== handoffId));
		if (activeHandoffRef.current === handoffId) setPhase("idle");
	};

	useEffect(() => {
		const stop = realtime.subscribeEvents((event: ServerEvent) => {
			if (event.type === "local_confirm.requested") {
				setQueue((current) => {
					if (current.some((item) => item.handoffId === event.request.handoffId)) return current;
					return [...current, event.request];
				});
				void invokeLocalFiles("host_bridge_focus_main").catch(() => {});
			} else if (event.type === "connector_request.updated") {
				if (event.request.state !== "pending" && event.request.state !== "dispatched") {
					setQueue((current) => {
						const next = current.filter(
							(item) => !(item.kind === "custom_connector" && item.targetId === event.request.id),
						);
						if (next.length !== current.length && next[0]?.handoffId !== current[0]?.handoffId) {
							setPhase("idle");
						}
						return next;
					});
				}
			}
		});
		return stop;
	}, [realtime]);

	const activeHandoffId = pending?.handoffId ?? null;
	useEffect(() => {
		if (!activeHandoffId) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [activeHandoffId]);

	if (!pending) return context ? <BrowserPermission key={context.sessionId} /> : null;

	const expiresAtMs = pending.expiresAt ? Date.parse(pending.expiresAt) : Number.NaN;
	const remainingSec = Number.isFinite(expiresAtMs) ? Math.max(0, Math.ceil((expiresAtMs - now) / 1_000)) : null;
	const expired = remainingSec === 0;
	const queuedCount = queue.length - 1;
	const busy = phase === "confirming" || phase === "denying";
	const close = () => {
		if (!busy) dismissHandoff(pending.handoffId);
	};

	if (pending.kind === "setting_device" && pending.setting) {
		const setting = pending.setting;
		const openTarget = () => {
			const target = resolveSettingTarget(setting.settingId);
			dismissHandoff(pending.handoffId);
			void navigate(target.route, target.connectorId ? { state: { connectorId: target.connectorId } } : undefined);
		};
		return (
			<Overlay
				open
				mode="wide"
				size="small"
				closeLabel={t("app.close")}
				title={t("connectors.localConfirm.settingTitle")}
				onClose={close}
				footer={
					<>
						<Button variant="secondary" onClick={close}>
							{t("app.close")}
						</Button>
						<Button variant="primary" disabled={expired} onClick={openTarget}>
							{t("connectors.localConfirm.settingOpen")}
						</Button>
					</>
				}
			>
				<div className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
					<div className="flex flex-wrap items-center gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
						<Settings aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-accent-text)]" />
						<span>{t("connectors.localConfirm.source", { device: pending.sourceDeviceName })}</span>
						{queuedCount > 0 ? (
							<Badge tone="neutral">{t("connectors.localConfirm.queuedCount", { count: queuedCount })}</Badge>
						) : null}
					</div>
					<p className="text-body text-[var(--color-text-primary)]">{setting.reason || setting.settingId}</p>
					{expired ? (
						<InlineError>{t("connectors.localConfirm.expired")}</InlineError>
					) : remainingSec !== null ? (
						<p className="text-micro text-[var(--color-text-tertiary)]">
							{t("connectors.localConfirm.expiresIn", { seconds: remainingSec })}
						</p>
					) : null}
				</div>
			</Overlay>
		);
	}

	const custom = pending.custom;
	if (!custom) return null;
	const requestId = pending.handoffId;

	const confirmCustom = async () => {
		if (!context || busy || expired) return;
		setPhase("confirming");
		try {
			await invokeLocalFiles("custom_connector_confirm", {
				context,
				confirm: {
					...(custom.connectionId ? { connectionId: custom.connectionId } : {}),
					revision: custom.revision,
					slug: custom.slug,
					entrySha256: custom.entrySha256,
					allowedTools: custom.allowedTools,
					...(custom.pollTool ? { pollTool: custom.pollTool } : {}),
					...(custom.recordEvents ? { recordEvents: custom.recordEvents } : {}),
					allowWake: custom.allowWake,
				},
			});
			dismissHandoff(requestId);
		} catch (failure) {
			if (activeHandoffRef.current !== requestId) return;
			const code = failure instanceof Error ? failure.message : String(failure);
			setPhase(code === "needs_reauth" ? "changed" : "error");
		}
	};

	const denyCustom = async () => {
		if (busy) return;
		setPhase("denying");
		try {
			await api.cancelConnectorRequest(pending.targetId);
			dismissHandoff(requestId);
		} catch {
			if (activeHandoffRef.current !== requestId) return;
			setPhase("error");
		}
	};

	const hasWriteAction = custom.allowedTools.some((name) =>
		/(create|update|delete|write|send|post|set|move)/i.test(name),
	);
	const isContinuous = Boolean(custom.pollTool || custom.allowWake);

	return (
		<Overlay
			open
			mode="wide"
			size="small"
			closeLabel={t("app.close")}
			title={t("connectors.localConfirm.title")}
			onClose={close}
			footer={
				<>
					<Button variant="secondary" loading={phase === "denying"} disabled={busy} onClick={() => void denyCustom()}>
						{t("connectors.localConfirm.deny")}
					</Button>
					<Button
						variant="primary"
						loading={phase === "confirming"}
						disabled={busy || !context || phase === "changed" || expired}
						onClick={() => void confirmCustom()}
					>
						{t("connectors.localConfirm.confirm")}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
				<div className="flex flex-wrap items-center gap-[var(--spacing-2)]">
					<LockKeyhole aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-accent-text)]" />
					<Badge tone="accent">{t("connectors.localConfirm.source", { device: pending.sourceDeviceName })}</Badge>
					{queuedCount > 0 ? (
						<Badge tone="neutral">{t("connectors.localConfirm.queuedCount", { count: queuedCount })}</Badge>
					) : null}
				</div>
				<div className="flex flex-col gap-[var(--spacing-1)]">
					<p className="text-body font-medium text-[var(--color-text-primary)]">{custom.name}</p>
					{custom.description ? (
						<p className="text-caption text-[var(--color-text-secondary)]">{custom.description}</p>
					) : null}
				</div>
				<dl className="flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)] text-caption">
					<div className="flex items-start justify-between gap-[var(--spacing-3)]">
						<dt className="shrink-0 text-[var(--color-text-secondary)]">{t("connectors.localConfirm.accessLabel")}</dt>
						<dd className="text-end font-medium text-[var(--color-text-primary)]">
							{t(hasWriteAction ? "connectors.localConfirm.accessReadWrite" : "connectors.localConfirm.accessReadOnly")}
						</dd>
					</div>
					<div className="flex items-start justify-between gap-[var(--spacing-3)]">
						<dt className="shrink-0 text-[var(--color-text-secondary)]">
							{t("connectors.localConfirm.frequencyLabel")}
						</dt>
						<dd className="text-end font-medium text-[var(--color-text-primary)]">
							{t(
								isContinuous
									? "connectors.localConfirm.frequencyContinuous"
									: "connectors.localConfirm.frequencyOnDemand",
							)}
						</dd>
					</div>
					<div className="flex items-start justify-between gap-[var(--spacing-3)]">
						<dt className="shrink-0 text-[var(--color-text-secondary)]">{t("connectors.localConfirm.revokeLabel")}</dt>
						<dd className="text-end text-[var(--color-text-secondary)]">{t("connectors.localConfirm.revokeHint")}</dd>
					</div>
				</dl>
				{custom.allowWake ? (
					<p className="text-caption text-[var(--color-accent-text)]">{t("connectors.localConfirm.wakeEnabled")}</p>
				) : null}
				{expired ? (
					<InlineError>{t("connectors.localConfirm.expired")}</InlineError>
				) : remainingSec !== null ? (
					<p className="text-micro text-[var(--color-text-tertiary)]">
						{t("connectors.localConfirm.expiresIn", { seconds: remainingSec })}
					</p>
				) : null}
				<details className="rounded-[var(--radius-control-sm)] border border-[var(--color-border-subtle)] p-[var(--spacing-2)] text-caption">
					<summary className="cursor-pointer select-none text-[var(--color-text-secondary)]">
						{t("connectors.localConfirm.technicalDetails")}
					</summary>
					<div className="mt-[var(--spacing-2)] flex flex-col gap-[var(--spacing-1)]">
						<span className="text-micro text-[var(--color-text-tertiary)]">
							{t("connectors.localConfirm.selectedTools")}
						</span>
						<ul className="flex flex-col gap-[var(--spacing-1)] font-mono text-micro text-[var(--color-text-primary)]">
							{custom.allowedTools.map((toolName) => (
								<li key={toolName}>• {toolName}</li>
							))}
							{custom.pollTool ? <li>• {t("connectors.localConfirm.pollTool", { tool: custom.pollTool })}</li> : null}
						</ul>
						<p className="font-mono text-micro text-[var(--color-text-tertiary)]">
							{t("connectors.localConfirm.hashPrefix", { hash: custom.entrySha256.slice(0, 12) })}
						</p>
					</div>
				</details>
				{phase === "changed" ? <InlineError>{t("connectors.requestCustomChanged")}</InlineError> : null}
				{phase === "error" ? <InlineError>{t("connectors.requestFailed")}</InlineError> : null}
			</div>
		</Overlay>
	);
}
