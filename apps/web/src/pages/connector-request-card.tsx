import { connectorRequestReason } from "@yonder/chat-model";
import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import { type ConnectorId, ERROR_CODES } from "@yonder/protocol";
import { Badge, Button, InlineError, LoadingRow, Spinner } from "@yonder/ui-components";
import { ApiError, useConnectorRequest, useConnectorRequestActions, useConnectorRequestDevices } from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, LockKeyhole, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "../features/me/connectors/connector-artwork.tsx";
import { localFilesSupported, useLocalFilesContext } from "../lib/local-files.ts";
import { CustomConnectorRequestCard } from "./custom-connector-request-card.tsx";

export function ConnectorRequestCard({ id }: { id: string }) {
	const { t } = useTranslation();
	const request = useConnectorRequest(id);
	const actions = useConnectorRequestActions();
	const local = useLocalFilesContext();
	const [selected, setSelected] = useState<string | null>();
	const [picking, setPicking] = useState(false);
	const deviceChoice = useId();
	const focusPicker = useRef(false);
	const row = request.data;
	const retry = row?.state === "expired" || row?.state === "failed";
	// A custom proposal is confirmed on its device, so this card never fetches a device list for it.
	const confirmable = !request.isError && (row?.state === "pending" || retry) && !row?.proposal;
	const folderOnDevice = localFilesSupported() && !!row?.deviceHintId && local?.deviceId === row.deviceHintId;
	const devices = useConnectorRequestDevices(id, confirmable);

	// A Bot-written connector's card is its own shape: it shows the manifest and is confirmed on
	// the target device, never by the in-app allow that this card pushes (03 §2).
	if (row?.proposal && !request.isError)
		return (
			<CustomConnectorRequestCard
				key={`${id}:${row.proposal.revision}:${row.proposal.entrySha256}`}
				row={row}
				onRefresh={() => void request.refetch()}
			/>
		);
	const connectorIds = row?.connectorIds;
	if (
		request.isError ||
		!row ||
		!Array.isArray(connectorIds) ||
		connectorIds.length === 0 ||
		connectorIds.some((id) => id !== "local-files" && id !== "computer-control")
	)
		return (
			<InteractionCard
				as="div"
				title={t("connectors.requestCardTitle")}
				label={t("connectors.requestCardTitle")}
				glyph={<LockKeyhole aria-hidden size={ICON_SIZE.md} />}
			>
				{request.isPending ? (
					<LoadingRow label={t("app.loading")} />
				) : (
					<InlineError onRetry={() => void request.refetch()} retryLabel={t("app.retry")}>
						{t("connectors.requestFailed")}
					</InlineError>
				)}
			</InteractionCard>
		);

	const selectable = devices.isError
		? []
		: (devices.data?.items ?? []).filter(
				(device) => device.online && device.supported && (!row.selectFolder || device.id === row.deviceHintId),
			);
	const preferred = row.deviceHintId ?? (retry ? row.deviceId : null);
	const sameHostDevice = selectable.find((item) => item.sameHost);
	const device =
		selected === undefined
			? (selectable.find((item) => item.id === preferred) ??
				(!preferred ? (sameHostDevice ?? (selectable.length === 1 ? selectable[0] : undefined)) : undefined))
			: selectable.find((item) => item.id === selected);
	const mayConfirm = confirmable && (!row.selectFolder || folderOnDevice);
	const showPicker = mayConfirm && (picking || !device);
	const deviceName = confirmable ? device?.name : row.deviceName;
	const scope = connectorIds.includes("local-files")
		? connectorIds.includes("computer-control")
			? "both"
			: "read"
		: "write";
	const settled = row.state === "granted" || row.state === "cancelled";
	const title =
		row.selectFolder && !settled
			? t("connectors.requestFolderTitle")
			: settled
				? t(`connectors.requestState.${row.state}`)
				: deviceName
					? t(`connectors.requestTitle.${scope}`, { device: deviceName })
					: t(confirmable ? "connectors.requestDevicesTitle" : "connectors.requestCardTitle");
	const reason = connectorRequestReason(row.reason);
	const range = row.selectFolder ? t("connectors.requestFolderScope") : t(`connectors.requestScope.${scope}`);
	const detail = row.selectFolder
		? t("connectors.requestFolderScope")
		: deviceName
			? reason
				? t("connectors.requestDetail", { reason, scope: range })
				: range
			: undefined;
	const canResume = row.state === "granted" && row.continuation === "failed" && !row.continuationFailure;
	const cancellable = row.state === "pending" || row.state === "dispatched";
	const busy = actions.confirm.isPending || actions.cancel.isPending;
	const failure = actions.confirm.error ?? actions.cancel.error;
	const storedFailure = row.failure;
	const Glyph = row.state === "granted" ? Check : row.state === "cancelled" ? X : LockKeyhole;

	function allow(deviceId: string, shownConnectors: ConnectorId[]) {
		actions.confirm.mutate(
			{ id, connectorIds: shownConnectors, deviceId, ...(row?.selectFolder ? { selectFolder: true } : {}) },
			{
				onError: (error) => {
					if (!(error instanceof ApiError)) return;
					if (error.code === "device_offline" || error.code === "device_required") {
						setSelected(null);
						void devices.refetch();
					}
					if (error.code === "request_changed") void request.refetch();
				},
			},
		);
	}

	const stateText = t(`connectors.requestState.${row.state}`);
	const settledCard = settled && !canResume;
	const settledTitle = row.selectFolder
		? t("connectors.requestFolderReceipt")
		: row.deviceName
			? t(`connectors.requestTitle.${scope}`, { device: row.deviceName })
			: t("connectors.requestCardTitle");
	return (
		<InteractionCard
			as="div"
			title={settledCard ? settledTitle : title}
			className={settledCard ? "interaction-card-settled" : "interaction-card-auth"}
			label={title}
			detail={
				row.selectFolder
					? range
					: settledCard
						? range
						: settled
							? row.deviceName
								? t("connectors.requestDevice", { device: row.deviceName })
								: undefined
							: detail
			}
			marker={
				settledCard ? (
					<span className="interaction-card-state-badge">
						<Glyph aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
						{stateText}
					</span>
				) : undefined
			}
			markerAside={settledCard}
			glyph={
				row.state === "dispatched" ? (
					<Spinner size="sm" label={t("connectors.requestState.dispatched")} />
				) : (
					<ConnectorArtwork
						id={connectorIds.includes("computer-control") ? "computer" : "local-files"}
						size={settledCard ? 24 : 28}
					/>
				)
			}
		>
			{row.state === "granted" && row.continuation === "failed" ? (
				<InlineError>{t(`connectors.requestContinuation.${row.continuationFailure ?? "failed"}`)}</InlineError>
			) : null}
			{retry || row.state === "dispatched" ? (
				<p className="interaction-card-status">{t(`connectors.requestState.${row.state}`)}</p>
			) : null}
			{row.state === "failed" && storedFailure ? (
				<InlineError>
					{(ERROR_CODES as readonly string[]).includes(storedFailure) ? t(`errors.${storedFailure}`) : storedFailure}
				</InlineError>
			) : null}
			{confirmable && row.selectFolder && !folderOnDevice ? (
				<p className="interaction-card-status">
					{t("connectors.requestFolderOnMac", { device: row.deviceName ?? "" })}
				</p>
			) : null}
			{showPicker ? (
				devices.isPending ? (
					<LoadingRow label={t("app.loading")} />
				) : devices.isError || !selectable.length ? (
					<InlineError onRetry={() => void devices.refetch()} retryLabel={t("app.retry")}>
						{t(devices.isError ? "connectors.loadFailed" : "connectors.requestDeviceOffline")}
					</InlineError>
				) : (
					<fieldset
						className="interaction-card-choices interaction-card-device-list"
						aria-label={t("connectors.requestDevicesTitle")}
						disabled={busy}
						ref={(list) => {
							if (!list || !focusPicker.current) return;
							focusPicker.current = false;
							list.querySelector<HTMLInputElement>("input:checked")?.focus();
						}}
					>
						{selectable.map((item) => {
							const checked = device?.id === item.id;
							return (
								<label
									key={item.id}
									className={`interaction-card-choice${checked ? " interaction-card-choice-selected" : ""}`}
								>
									<input
										type="radio"
										name={deviceChoice}
										checked={checked}
										className="mt-[var(--spacing-1)] shrink-0 accent-[var(--color-accent)]"
										onChange={() => {
											setPicking(true);
											setSelected(item.id);
										}}
									/>
									<span className="interaction-card-device-name">{item.name}</span>
									{item.sameHost ? <Badge tone="accent">{t("connectors.requestSameHostBadge")}</Badge> : null}
								</label>
							);
						})}
					</fieldset>
				)
			) : null}
			{cancellable || (confirmable && device) || canResume ? (
				<InteractionCardActions as="div">
					{confirmable && device && !showPicker && selectable.length > 1 ? (
						<Button
							variant="ghost"
							onClick={() => {
								focusPicker.current = true;
								setPicking(true);
							}}
							disabled={busy}
						>
							{t("connectors.requestSwitchDevice")}
						</Button>
					) : null}
					{cancellable ? (
						<Button
							loading={actions.cancel.isPending}
							disabled={actions.confirm.isPending}
							onClick={() => actions.cancel.mutate(id)}
						>
							{t(row.state === "pending" ? "connectors.requestDeny" : "app.cancel")}
						</Button>
					) : null}
					{mayConfirm && device ? (
						<Button
							variant="primary"
							loading={actions.confirm.isPending}
							disabled={actions.cancel.isPending}
							onClick={() => allow(device.id, connectorIds)}
						>
							{t(
								row.selectFolder
									? "connectors.requestFolderChoose"
									: retry
										? "connectors.requestRetry"
										: "connectors.requestAllow",
							)}
						</Button>
					) : null}
					{canResume ? (
						<Button loading={actions.resume.isPending} onClick={() => actions.resume.mutate(id)}>
							{t("connectors.requestContinue")}
						</Button>
					) : null}
				</InteractionCardActions>
			) : null}
			{canResume && actions.resume.error ? <InlineError>{t("connectors.requestContinueFailed")}</InlineError> : null}
			{failure && !settled ? (
				<InlineError>
					{failure instanceof ApiError ? t(`errors.${failure.code}`) : t("connectors.requestFailed")}
				</InlineError>
			) : null}
		</InteractionCard>
	);
}
