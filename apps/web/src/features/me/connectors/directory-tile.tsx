import type { ConnectorInstance, MailCloudProviderId } from "@yonder/protocol";
import { Button, ConnectorArtwork, ListGroup, ListRow } from "@yonder/ui-components";
import { useMailAccounts, useMailProviders } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { AlertCircle, Check, Loader, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountConnectorPanel } from "./account-connector-panel.tsx";
import { ConnectorPanel } from "./connector-panel.tsx";
import { type ConnectorStatus, connectedForDisplay, mailStatus, snapshotUnavailable } from "./connector-status.ts";
import { useCustomDirectoryStatus } from "./custom-connector-receipt.ts";

export const directoryStatusLabels = {
	available: "connectors.connect",
	ready: "connectors.mail.status.connected",
	connected: "connectors.mail.status.connected",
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
	return Number(connectedForDisplay(b.status)) - Number(connectedForDisplay(a.status));
}

interface TileProps {
	id: string;
	brand?: string | undefined;
	name: string;
	description: string;
	status: ConnectorStatus;
	device?: boolean;
	custom?: ConnectorInstance | undefined;
	onOpen: () => void;
}

export function WelcomeTile({ id, brand, name, description, status, onOpen }: TileProps) {
	const { t } = useTranslation();
	const hint = useId();
	const key = status.reason ?? status.kind;
	const label = t(key === "offline" ? "connectors.directory.authorizedOffline" : directoryStatusLabels[key]);
	const badge =
		key === "available"
			? "bg-[var(--color-accent-subtle)] text-[var(--color-accent-text)]"
			: connectedForDisplay(status)
				? "bg-[color-mix(in_srgb,var(--color-success)_10%,transparent)] text-[var(--color-success)]"
				: "bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]";
	return (
		<button
			type="button"
			aria-label={`${label} · ${name}`}
			aria-describedby={hint}
			aria-haspopup="dialog"
			className="flex min-h-[68px] min-w-0 items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] border border-[var(--color-border-subtle)] bg-[color-mix(in_srgb,var(--color-bg-card-chrome)_72%,transparent)] px-[var(--spacing-4)] py-[var(--spacing-2)] text-left transition-colors hover:bg-[var(--color-bg-card-chrome)] active:bg-[var(--color-bg-subtle)] sm:min-h-[72px]"
			onClick={onOpen}
		>
			<ConnectorArtwork id={id} brand={brand} size={40} />
			<span className="flex min-w-0 flex-1 flex-col gap-[var(--spacing-hair)] [overflow-wrap:anywhere]">
				<span className="text-body font-medium text-[var(--color-text-primary)]">{name}</span>
				<span id={hint} className="text-caption text-[var(--color-text-tertiary)]">
					{description}
				</span>
			</span>
			<span
				className={`max-w-[38%] rounded-[var(--radius-full)] px-[var(--spacing-3)] py-[var(--spacing-1)] text-center text-caption font-medium [overflow-wrap:anywhere] ${badge}`}
			>
				{label}
			</span>
		</button>
	);
}

export function DirectoryTile(props: TileProps) {
	return props.custom && (props.status.ready || props.status.kind === "offline") ? (
		<CustomDirectoryTile {...props} item={props.custom} />
	) : (
		<DirectoryEntry {...props} />
	);
}

function CustomDirectoryTile({ item, ...props }: TileProps & { item: ConnectorInstance }) {
	const summary = useCustomDirectoryStatus(item, props.status.kind === "offline");
	return <DirectoryEntry {...props} summary={summary} />;
}

export function DirectoryEntry({
	id,
	brand,
	name,
	description,
	status,
	device = false,
	onOpen,
	summary,
}: TileProps & {
	summary?: ReturnType<typeof useCustomDirectoryStatus>;
}) {
	const { t } = useTranslation();
	// At the capability level a disconnected device still retains its authorization.
	const key = status.reason ?? status.kind;
	const label =
		summary?.text ??
		t(device && key === "offline" ? "connectors.directory.authorizedOffline" : directoryStatusLabels[key]);
	const title = status.kind === "unknown" ? name : `${label} · ${name}`;
	const Icon = summary?.loading ? Loader : summary?.failed ? AlertCircle : statusIcon(status);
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
					(summary?.text ?? description)
				)
			}
			trailing={
				Icon ? (
					<span title={label}>
						<Icon
							aria-hidden
							size={ICON_SIZE.sm}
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
		const description =
			provider.id === "gmail" && !provider.available
				? t("connectors.mail.oauth.notConfigured")
				: t(`connectors.mail.providers.${provider.id}.description`);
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
