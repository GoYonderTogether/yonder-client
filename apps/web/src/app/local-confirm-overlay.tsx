import type { LocalConfirmRequestPayload, ServerEvent } from "@yonder/protocol";
import { Badge, Button, InlineError } from "@yonder/ui-components";
import { useApi, useData } from "@yonder/ui-data";
import { Overlay } from "@yonder/ui-shell";
import { LockKeyhole, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { invokeLocalFiles, localFilesSupported, useLocalFilesContext } from "../lib/local-files.ts";

function settingRouteFor(settingId: string | undefined): string {
	if (!settingId) return "/me/devices";
	if (settingId.includes("connector")) return "/me/connectors";
	if (settingId.includes("notification")) return "/me/general";
	if (settingId.includes("model") || settingId.includes("provider")) return "/me/models";
	return "/me/devices";
}

/**
 * Desktop-only global confirmation overlay triggered when a verified same-host Web tab requests
 * a local desktop confirmation (`local_confirm.requested`). The desktop never auto-approves: the
 * owner sees the exact permissions + SHA-256 prefix and must click Confirm locally, after which
 * Rust re-verifies the file hash on disk and writes the local grant.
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
	const [pending, setPending] = useState<LocalConfirmRequestPayload | null>(null);
	const [phase, setPhase] = useState<"idle" | "confirming" | "denying" | "changed" | "error">("idle");

	useEffect(() => {
		const stop = realtime.subscribeEvents((event: ServerEvent) => {
			if (event.type === "local_confirm.requested") {
				setPending(event.request);
				setPhase("idle");
				void invokeLocalFiles("host_bridge_focus_main").catch(() => {});
			} else if (event.type === "connector_request.updated") {
				setPending((current) => {
					if (current?.kind !== "custom_connector" || current.targetId !== event.request.id) return current;
					if (event.request.state !== "pending" && event.request.state !== "dispatched") return null;
					return current;
				});
			}
		});
		return stop;
	}, [realtime]);

	if (!pending) return null;

	const busy = phase === "confirming" || phase === "denying";
	const close = () => {
		if (!busy) setPending(null);
	};

	if (pending.kind === "setting_device" && pending.setting) {
		const setting = pending.setting;
		const openTarget = () => {
			const route = settingRouteFor(setting.settingId);
			setPending(null);
			void navigate(route);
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
						<Button variant="primary" onClick={openTarget}>
							{t("connectors.localConfirm.settingOpen")}
						</Button>
					</>
				}
			>
				<div className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
					<div className="flex items-center gap-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
						<Settings aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-accent-text)]" />
						<span>{t("connectors.localConfirm.source", { device: pending.sourceDeviceName })}</span>
					</div>
					<p className="text-body text-[var(--color-text-primary)]">{setting.reason || setting.settingId}</p>
				</div>
			</Overlay>
		);
	}

	const custom = pending.custom;
	if (!custom) return null;

	const confirmCustom = async () => {
		if (!context || busy) return;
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
					allowWake: custom.allowWake,
				},
			});
			setPending(null);
		} catch (failure) {
			const code = failure instanceof Error ? failure.message : String(failure);
			setPhase(code === "needs_reauth" ? "changed" : "error");
		}
	};

	const denyCustom = async () => {
		if (busy) return;
		setPhase("denying");
		try {
			await api.cancelConnectorRequest(pending.targetId);
			setPending(null);
		} catch {
			setPhase("error");
		}
	};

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
						disabled={busy || !context || phase === "changed"}
						onClick={() => void confirmCustom()}
					>
						{t("connectors.localConfirm.confirm")}
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-5)]">
				<div className="flex items-center gap-[var(--spacing-2)]">
					<LockKeyhole aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-accent-text)]" />
					<Badge tone="accent">{t("connectors.localConfirm.source", { device: pending.sourceDeviceName })}</Badge>
				</div>
				<div className="flex flex-col gap-[var(--spacing-1)]">
					<p className="text-body font-medium text-[var(--color-text-primary)]">{custom.name}</p>
					{custom.description ? (
						<p className="text-caption text-[var(--color-text-secondary)]">{custom.description}</p>
					) : null}
					<p className="text-caption text-[var(--color-text-tertiary)]">{t("connectors.localConfirm.description")}</p>
				</div>
				<div className="flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-control-sm)] bg-[var(--color-bg-subtle)] p-[var(--spacing-3)]">
					<span className="text-micro font-medium text-[var(--color-text-secondary)]">
						{t("connectors.localConfirm.selectedTools")}
					</span>
					<ul className="flex flex-col gap-[var(--spacing-1)] text-caption text-[var(--color-text-primary)]">
						{custom.allowedTools.map((toolName) => (
							<li key={toolName} className="font-mono">
								• {toolName}
							</li>
						))}
					</ul>
					{custom.allowWake ? (
						<p className="text-caption text-[var(--color-accent-text)]">{t("connectors.localConfirm.wakeEnabled")}</p>
					) : null}
					<p className="font-mono text-micro text-[var(--color-text-tertiary)]">
						{t("connectors.localConfirm.hashPrefix", { hash: custom.entrySha256.slice(0, 12) })}
					</p>
				</div>
				{phase === "changed" ? <InlineError>{t("connectors.requestCustomChanged")}</InlineError> : null}
				{phase === "error" ? <InlineError>{t("connectors.requestFailed")}</InlineError> : null}
			</div>
		</Overlay>
	);
}
