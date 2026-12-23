import type { MailCloudProviderId } from "@yonder/protocol";
import { Button, ListGroup, ListRow } from "@yonder/ui-components";
import { useMailAccounts, useMailProviders } from "@yonder/ui-data";
import { AlertCircle, Check, Loader, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountConnectorPanel } from "./account-connector-panel.tsx";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import { ConnectorPanel } from "./connector-panel.tsx";
import { type ConnectorStatus, mailStatus, snapshotUnavailable } from "./connector-status.ts";

export const directoryStatusLabels = {
	available: "connectors.connect",
	ready: "connectors.mail.status.connected",
	issue: "connectors.directory.issue",
	loading: "app.loading",
	unknown: "connectors.directory.unknown",
	offline: "connectors.mail.status.offline",
	repair: "connectors.fileAccess.legacy",
	partial: "connectors.connectedPartially",
	limited: "connectors.selectedPhotosOnly",
	reauth: "connectors.mail.needsReauth",
	disabled: "connectors.mail.status.disabled",
	fault: "connectors.directory.fault",
	verifying: "connectors.mail.status.verifying",
	unavailable: "connectors.mail.unavailable",
};

function statusIcon(status: ConnectorStatus) {
	if (status.kind === "loading") return Loader;
	if (status.kind === "unknown") return null;
	if (status.kind === "issue" || status.kind === "offline") return AlertCircle;
	return status.connected ? Check : Plus;
}

export function connectedFirst(a: { status: ConnectorStatus }, b: { status: ConnectorStatus }) {
	return Number(b.status.ready) - Number(a.status.ready);
}

export function DirectoryTile({
	id,
	brand,
	name,
	description,
	status,
	device = false,
	onOpen,
}: {
	id: string;
	brand?: string | undefined;
	name: string;
	description: string;
	status: ConnectorStatus;
	device?: boolean;
	onOpen: () => void;
}) {
	const { t } = useTranslation();
	// At the capability level a disconnected device still retains its authorization.
	const key = status.reason ?? status.kind;
	const label = t(device && key === "offline" ? "connectors.directory.authorizedOffline" : directoryStatusLabels[key]);
	const title = status.kind === "unknown" ? name : `${label} · ${name}`;
	const Icon = statusIcon(status);
	const danger = Icon === AlertCircle && key !== "disabled" && key !== "offline";
	return (
		<ListRow
			title={<span title={title}>{name}</span>}
			aria-label={title}
			leading={<ConnectorArtwork id={id} brand={brand} size={28} />}
			subtitle={
				Icon === AlertCircle ? (
					<span className={danger ? "text-[var(--color-danger)]" : undefined}>{label}</span>
				) : (
					description
				)
			}
			trailing={
				Icon ? (
					<span title={label}>
						<Icon
							aria-hidden
							size={18}
							className={
								danger
									? "text-[var(--color-danger)]"
									: Icon === Check
										? "text-[var(--color-success)]"
										: Icon === Loader
											? "motion-safe:animate-spin"
											: undefined
							}
						/>
					</span>
				) : null
			}
			onClick={onOpen}
		/>
	);
}
export function useDirectoryMail(enabled: boolean) {
	const { t } = useTranslation();
	const providers = useMailProviders(enabled);
	const accounts = useMailAccounts(enabled);
	const [selected, setSelected] = useState<MailCloudProviderId | null>(null);
	const close = () => setSelected(null);
	const missing = snapshotUnavailable(accounts.data) || snapshotUnavailable(providers.data);
	const items = (providers.data?.items ?? []).map((provider) => {
		const bound = (accounts.data?.items ?? []).filter((account) => account.provider === provider.id);
		const status = mailStatus(bound, {
			providerAvailable: provider.available,
			snapshotUnavailable: missing,
			loading: accounts.isLoading,
			error: accounts.isError || (!accounts.data && !accounts.isLoading),
		});
		const name = t(`connectors.mail.providers.${provider.id}.name`);
		const description = t(`connectors.mail.providers.${provider.id}.description`);
		return { provider, bound, status, name, description };
	});
	const active = items.find((item) => item.provider.id === selected);
	return {
		items: items.map(({ provider, status, name, description, bound }) => ({
			id: provider.id,
			brand: provider.id,
			status,
			name,
			description,
			device: false,
			keywords: bound.flatMap((account) => [account.email, account.displayName, ...(account.aliases ?? [])]),
			onOpen: () => setSelected(provider.id),
		})),
		notice:
			!providers.data && providers.isLoading ? (
				<p role="status">{t("app.loading")}</p>
			) : !providers.data && providers.isError ? (
				<Button variant="link" onClick={() => void providers.refetch()}>
					{t("connectors.loadFailed")} · {t("app.retry")}
				</Button>
			) : null,
		panel:
			active &&
			(active.status.kind === "unknown" ||
			active.status.kind === "loading" ||
			active.status.reason === "unavailable" ? (
				<ConnectorPanel
					onClose={close}
					preview={{
						title: active.name,
						artwork: active.provider.id,
						description: active.description,
						content: missing ? (
							active.bound.length ? (
								<ListGroup title={t("connectors.mail.accountsTitle")}>
									{active.bound.map((account) => (
										<ListRow
											key={account.id}
											disabled
											title={account.email}
											subtitle={account.displayName !== account.email ? account.displayName : undefined}
										/>
									))}
								</ListGroup>
							) : null
						) : (
							<div className="space-y-[var(--spacing-3)]">
								<p role="status">
									{t(
										active.status.kind === "loading"
											? "app.loading"
											: active.status.reason === "unavailable"
												? "connectors.mail.unavailable"
												: "connectors.directory.accountError",
									)}
								</p>
								{active.status.kind === "unknown" && (
									<Button variant="link" onClick={() => void accounts.refetch()}>
										{t("app.retry")}
									</Button>
								)}
							</div>
						),
					}}
				/>
			) : (
				<AccountConnectorPanel
					key={active.provider.id}
					provider={active.provider}
					accounts={active.bound}
					onClose={close}
				/>
			)),
	};
}
