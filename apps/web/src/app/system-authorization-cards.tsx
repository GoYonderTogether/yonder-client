import type { DeviceSummary } from "@yonder/protocol";
import { Button, Card } from "@yonder/ui-components";
import { useConnectors } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type EnvStatus, envEnsure, envProgress, envRepair, envStatus, listenEnvChanged } from "../lib/env.ts";
import { openMacDiskAccessSettings } from "../lib/mac-permissions.ts";

/** One row of the form: what it is, where it stands, and at most one action. */
export function AuthorizationCard({
	description,
	status,
	action,
}: {
	description: string;
	status: string;
	action?: (describedBy: string) => ReactNode;
}) {
	const id = useId();
	return (
		<Card className="flex flex-wrap items-center justify-between gap-[var(--spacing-3)]">
			<div className="min-w-0 flex-1 basis-1/2">
				<p id={id} className="text-body text-[var(--color-text-primary)]">
					{description}
				</p>
				<p className="text-caption text-[var(--color-text-tertiary)]">{status}</p>
			</div>
			{action?.(id)}
		</Card>
	);
}

/**
 * Read-only. The switch lives on the connector page, so the two places cannot disagree; this row
 * is where the owner is told what the terminal allows.
 */
export function TerminalCard({ device }: { device: DeviceSummary }) {
	const { t } = useTranslation();
	const connectors = useConnectors();
	const on = connectors.data?.items.some(
		(item) =>
			item.deviceId === device.id &&
			item.connectorId === "computer-control" &&
			item.scope === "device" &&
			item.capabilities.terminal === true,
	);
	const status = connectors.data
		? t(on ? "me.macPermissions.terminal.on" : "me.macPermissions.terminal.off")
		: t(connectors.isError ? "me.macPermissions.status.unknown" : "app.loading");
	return <AuthorizationCard description={t("me.macPermissions.terminal.description")} status={status} />;
}

/** macOS has no programmatic query for Full Disk Access, so the state stays unknown rather than guessed. */
export function DiskAccessCard({ onError }: { onError: (key: string | null) => void }) {
	const { t } = useTranslation();
	const [busy, setBusy] = useState(false);
	async function open() {
		if (busy) return;
		setBusy(true);
		onError(null);
		try {
			await openMacDiskAccessSettings();
		} catch {
			onError("me.macPermissions.failed");
		} finally {
			setBusy(false);
		}
	}
	return (
		<AuthorizationCard
			description={t("me.macPermissions.disk.description")}
			status={t("me.macPermissions.disk.status")}
			action={(describedBy) => (
				<Button variant="secondary" size="sm" aria-describedby={describedBy} loading={busy} onClick={() => void open()}>
					{t("me.macPermissions.disk.open")}
				</Button>
			)}
		/>
	);
}

type EnvView = EnvStatus | "unknown" | null;

/** An answer without a state (an older shell, a stub) is not a status; say so rather than guess. */
const readable = (status: EnvStatus | null | undefined): EnvView =>
	status && typeof status.state === "string" ? status : "unknown";

export function EnvironmentCard({ onError }: { onError: (key: string | null) => void }) {
	const { t } = useTranslation();
	const [env, setEnv] = useState<EnvView>(null);
	const [repairing, setRepairing] = useState(false);
	const revision = useRef(0);
	const refresh = useCallback(async () => {
		const current = ++revision.current;
		try {
			const next = await envStatus();
			if (current === revision.current) setEnv(readable(next));
		} catch {
			if (current === revision.current) setEnv("unknown");
		}
	}, []);
	useEffect(() => {
		void refresh();
		const stop = listenEnvChanged(() => void refresh()).catch(() => undefined);
		return () => {
			revision.current++;
			void stop.then((unlisten) => unlisten?.());
		};
	}, [refresh]);

	async function prepareEnvironment(installMissing: boolean) {
		if (repairing) return;
		setRepairing(true);
		onError(null);
		try {
			const next = installMissing ? await envEnsure() : await envRepair("all");
			revision.current++;
			setEnv(readable(next));
		} catch {
			onError(installMissing ? "me.macPermissions.env.installFailed" : "me.macPermissions.env.failed");
		} finally {
			setRepairing(false);
		}
	}

	const percent = env && env !== "unknown" && env.state === "preparing" ? envProgress(env) : null;
	const installMissing = !!env && env !== "unknown" && env.state === "on_demand";
	const status =
		env === null
			? t("app.loading")
			: env === "unknown"
				? t("me.macPermissions.status.unknown")
				: env.state === "ready"
					? t("me.macPermissions.env.ready")
					: env.state === "preparing"
						? percent === null
							? t("me.macPermissions.env.preparing")
							: t("me.macPermissions.env.preparingPercent", { percent })
						: env.state === "on_demand"
							? t("me.macPermissions.env.onDemand")
							: env.state === "needs_repair"
								? t("me.macPermissions.env.needsRepair")
								: t("me.macPermissions.env.unavailable");
	return (
		<AuthorizationCard
			description={t("me.macPermissions.env.description")}
			status={status}
			action={(describedBy) =>
				installMissing || (env && env !== "unknown" && env.state === "needs_repair") ? (
					<Button
						variant="secondary"
						size="sm"
						aria-describedby={describedBy}
						loading={repairing}
						onClick={() => void prepareEnvironment(installMissing)}
					>
						{t(installMissing ? "me.macPermissions.env.install" : "me.macPermissions.env.repair")}
					</Button>
				) : null
			}
		/>
	);
}
