import { isSettingId, type LocalConfirmRequestPayload, SETTINGS_CATALOG, type ServerEvent } from "@yonder/protocol";
import { Badge, Button, InlineError } from "@yonder/ui-components";
import { useConnectorRequest, useConnectorRequestActions, useData } from "@yonder/ui-data";
import { Overlay } from "@yonder/ui-shell";
import { LockKeyhole, Settings } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { currentCustomProposal, customConfirmation } from "../lib/custom-connector-access.ts";
import { invokeLocalFiles, localFilesSupported, useLocalFilesContext } from "../lib/local-files.ts";
import { CustomConnectorScope, CustomScopeIntro } from "../pages/custom-connector-scope.tsx";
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
 * a local desktop confirmation (`local_confirm.requested`). A retry refreshes the same pending card.
 * Unrelated requests stay queued, and an expired handoff permits neither decision.
 */
export function LocalConfirmOverlay() {
	if (!localFilesSupported()) return null;
	return <DesktopLocalConfirmOverlay />;
}

function DesktopLocalConfirmOverlay() {
	const { t } = useTranslation();
	const { realtime } = useData();
	const context = useLocalFilesContext();
	const navigate = useNavigate();
	const [queue, setQueue] = useState<LocalConfirmRequestPayload[]>([]);
	const [now, setNow] = useState(() => Date.now());

	const pending = queue[0] ?? null;

	const dismissHandoff = (handoffId: string) => {
		setQueue((current) => current.filter((item) => item.handoffId !== handoffId));
	};

	useEffect(() => {
		const stop = realtime.subscribeEvents((event: ServerEvent) => {
			if (event.type === "local_confirm.requested") {
				setQueue((current) => {
					if (current.some((item) => item.handoffId === event.request.handoffId)) return current;
					// Retrying the same proposal replaces its stale handoff in place, never a different request.
					if (event.request.kind === "custom_connector") {
						const index = current.findIndex(
							(item) => item.kind === "custom_connector" && item.targetId === event.request.targetId,
						);
						if (index >= 0) return current.map((item, i) => (i === index ? event.request : item));
					}
					return [...current, event.request];
				});
				void invokeLocalFiles("host_bridge_focus_main").catch(() => {});
			} else if (event.type === "connector_request.updated") {
				if (event.request.state !== "pending" && event.request.state !== "dispatched") {
					setQueue((current) =>
						current.filter((item) => !(item.kind === "custom_connector" && item.targetId === event.request.id)),
					);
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
	const close = () => dismissHandoff(pending.handoffId);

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

	if (pending.kind !== "custom_connector" || !pending.custom) return null;
	return (
		<CustomHandoff
			key={JSON.stringify([pending.handoffId, context?.sessionId, context?.deviceId])}
			pending={pending}
			custom={pending.custom}
			context={context}
			remainingSec={remainingSec}
			queuedCount={queuedCount}
			close={close}
		/>
	);
}

function CustomHandoff({
	pending,
	custom,
	context,
	remainingSec,
	queuedCount,
	close,
}: {
	pending: LocalConfirmRequestPayload;
	custom: NonNullable<LocalConfirmRequestPayload["custom"]>;
	context: ReturnType<typeof useLocalFilesContext>;
	remainingSec: number | null;
	queuedCount: number;
	close: () => void;
}) {
	const { t } = useTranslation();
	const request = useConnectorRequest(pending.targetId);
	const { cancel } = useConnectorRequestActions();
	const [phase, setPhase] = useState<"idle" | "confirming" | "denying" | "changed" | "error">("idle");
	const live = useRef(false);
	useLayoutEffect(() => {
		live.current = true;
		return () => {
			live.current = false;
		};
	}, []);
	const proposal = currentCustomProposal(request.data, pending.targetId, context?.deviceId, custom);
	const expired = remainingSec === null || remainingSec === 0;
	const busy = phase === "confirming" || phase === "denying";
	const unavailable = request.isError || request.isPaused;
	const disabled =
		busy ||
		expired ||
		unavailable ||
		!proposal ||
		request.isFetching ||
		!custom.allowedTools.length ||
		phase === "changed";
	const polling = proposal?.manifest.poll && custom.allowedTools.includes(proposal.manifest.poll.tool);
	const access =
		proposal && request.data ? customConfirmation(request.data, proposal, custom.allowedTools, custom.allowWake) : null;
	async function decide(allow: boolean) {
		if (disabled || !context || !access) return;
		setPhase(allow ? "confirming" : "denying");
		try {
			const latest = await request.refetch();
			if (!live.current) return;
			if (
				!latest.isSuccess ||
				latest.isPaused ||
				Date.parse(pending.expiresAt) <= Date.now() ||
				!currentCustomProposal(latest.data, pending.targetId, context.deviceId, custom)
			) {
				setPhase("error");
				return;
			}
			if (allow) await invokeLocalFiles("custom_connector_confirm", { context, confirm: access });
			else await cancel.mutateAsync(pending.targetId);
			close();
		} catch (failure) {
			if (!live.current) return;
			const code = failure instanceof Error ? failure.message : String(failure);
			setPhase(code === "needs_reauth" ? "changed" : "error");
		}
	}

	return (
		<Overlay
			open
			mode="wide"
			size="small"
			closeLabel={t("app.close")}
			title={t("connectors.localConfirm.title")}
			onClose={() => {
				if (!busy) close();
			}}
			footer={
				<>
					<Button
						variant="secondary"
						loading={phase === "denying"}
						disabled={disabled}
						onClick={() => void decide(false)}
					>
						{t("connectors.localConfirm.deny")}
					</Button>
					<Button
						variant="primary"
						loading={phase === "confirming"}
						disabled={disabled}
						onClick={() => void decide(true)}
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
				</div>
				{proposal && access ? (
					<>
						<CustomScopeIntro manifest={proposal.manifest} detail={custom.description} allowed={custom.allowedTools} />
						<CustomConnectorScope manifest={proposal.manifest} granted={access} />
						<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.localConfirm.revokeHint")}</p>
					</>
				) : null}
				{unavailable ? (
					<InlineError onRetry={() => void request.refetch()} retryLabel={t("app.retry")}>
						{t("connectors.requestCustomReadOnly")}
					</InlineError>
				) : !proposal && !request.isPending ? (
					<InlineError>{t("connectors.requestCustomInvalid")}</InlineError>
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
							{polling && custom.pollTool ? (
								<li>• {t("connectors.localConfirm.pollTool", { tool: custom.pollTool })}</li>
							) : null}
						</ul>
						<p className="font-mono text-micro text-[var(--color-text-tertiary)]">
							{t("connectors.localConfirm.hashPrefix", { hash: custom.entrySha256.slice(0, 12) })}
						</p>
					</div>
				</details>
				{phase === "changed" ? <InlineError>{t("connectors.requestCustomChanged")}</InlineError> : null}
				{phase === "error" && !unavailable && proposal ? (
					<InlineError>{t("connectors.requestFailed")}</InlineError>
				) : null}
			</div>
		</Overlay>
	);
}
