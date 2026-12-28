import { connectorRequestReason } from "@yonder/chat-model";
import { InteractionCard, InteractionCardActions } from "@yonder/chat-presentation";
import {
	type ConfirmConnectorRequest,
	type ConnectorRequestCapability,
	type ConnectorRequestView,
	type DeviceSummary,
	ERROR_CODES,
} from "@yonder/protocol";
import {
	Badge,
	Button,
	ConnectorArtwork,
	InlineError,
	ListGroup,
	ListOption,
	LoadingRow,
	Spinner,
} from "@yonder/ui-components";
import {
	ApiError,
	useConnectorRequest,
	useConnectorRequestActions,
	useConnectorRequestDevices,
	useDevices,
} from "@yonder/ui-data";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Check, LockKeyhole, TriangleAlert, WifiOff, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FileAccessSelect } from "../features/me/connectors/file-access-select.tsx";
import { PermissionChoice } from "../features/me/connectors/permission-choice.tsx";
import { DeviceReference, DeviceText } from "../features/shared/device-reference.tsx";
import { localFilesSupported, useLocalFilesContext } from "../lib/local-files.ts";
import { CustomConnectorRequestCard } from "./custom-connector-request-card.tsx";

const capabilityNames = {
	readFiles: "localFiles",
	fileTools: "computerControl",
	terminal: "terminal",
	desktop: "desktop",
	browser: "browser",
} as const;

// Never downgrade a malformed subset request to the legacy all-or-nothing confirmation.
function validCapabilities(row: ConnectorRequestView) {
	const { requestedCapabilities: requested, selectedCapabilities: selected, dispatchSeq, connectorIds } = row;
	if (requested === undefined) return selected === undefined;
	if (row.selectFolder || !Number.isSafeInteger(dispatchSeq) || (dispatchSeq ?? -1) < 0) return false;
	if (!Array.isArray(requested) || !requested.length || new Set(requested).size !== requested.length) return false;
	if (requested.some((key) => typeof key !== "string" || !Object.hasOwn(capabilityNames, key))) return false;
	if (connectorIds.includes("local-files") !== requested.includes("readFiles")) return false;
	if (connectorIds.includes("computer-control") !== requested.some((key) => key !== "readFiles")) return false;
	if (selected === undefined) return row.state !== "granted" && row.state !== "dispatched";
	return (
		Array.isArray(selected) &&
		selected.length > 0 &&
		new Set(selected).size === selected.length &&
		selected.every((key) => requested.includes(key)) &&
		(!requested.includes("readFiles") ||
			!selected.includes("fileTools") ||
			selected.includes("readFiles") ||
			row.state === "granted" ||
			row.state === "dispatched")
	);
}

const nonFaults = new Set([
	"device_offline",
	"disconnected",
	"device_required",
	"request_changed",
	"cancelled",
	"folder_selection_cancelled",
	"folder_permission_denied",
	"permission_denied",
	"forbidden",
]);

function FaultGlyph() {
	return <TriangleAlert aria-hidden size={26} strokeWidth={ICON_STROKE.normal} />;
}

function RemoteFolderHint({
	row,
	devices,
	target,
}: {
	row: ConnectorRequestView;
	devices: ReturnType<typeof useDevices>;
	target: DeviceSummary | undefined;
}) {
	const { t } = useTranslation();
	if (devices.isPending && !devices.isPaused) return <LoadingRow label={t("app.loading")} />;
	const name = target?.remark?.trim() || target?.name || row.deviceName;
	if (target?.status === "online")
		return (
			<p className="interaction-card-status">
				<DeviceText
					name={name}
					device={target}
					status="online"
					text={t("connectors.requestFolderOnMac", { device: name || "Mac" })}
				/>
			</p>
		);
	return (
		<InlineError onRetry={() => void devices.refetch()} retryLabel={t("app.retry")}>
			{name ? <DeviceReference name={name} device={target} status={target?.status} /> : null}{" "}
			{t(
				target?.status === "offline"
					? "connectors.requestDeviceOffline"
					: devices.isError
						? "connectors.loadFailed"
						: "connectors.unavailable",
			)}
		</InlineError>
	);
}

export function ConnectorRequestCard({ id }: { id: string }) {
	const { t } = useTranslation();
	const request = useConnectorRequest(id);
	const actions = useConnectorRequestActions();
	const local = useLocalFilesContext();
	const [selected, setSelected] = useState<string | null>();
	const [excluded, setExcluded] = useState<ConnectorRequestCapability[]>([]);
	const [picking, setPicking] = useState(false);
	const deviceChoice = useId();
	const focusPicker = useRef(false);
	const row = request.data;
	const retry = row?.state === "expired" || row?.state === "failed";
	// A custom proposal is confirmed on its device, so this card never fetches a device list for it.
	const confirmable = !request.isError && (row?.state === "pending" || retry) && !row?.proposal;
	const folderOnDevice = localFilesSupported() && !!row?.deviceHintId && local?.deviceId === row.deviceHintId;
	const remoteFolder = confirmable && row.selectFolder && !folderOnDevice;
	// Remote folder observers need live presence, not a list of devices eligible to grant access.
	const presence = useDevices({ enabled: !!remoteFolder, live: true });
	const devices = useConnectorRequestDevices(id, confirmable && !remoteFolder);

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
		connectorIds.some((id) => id !== "local-files" && id !== "computer-control") ||
		!validCapabilities(row)
	) {
		const title = t(request.isPending ? "connectors.requestCardTitle" : "connectors.requestLoadFault");
		return (
			<InteractionCard
				as="div"
				title={title}
				label={title}
				className={request.isPending ? undefined : "interaction-card-auth interaction-card-fault"}
				glyph={request.isPending ? <LockKeyhole aria-hidden size={ICON_SIZE.md} /> : <FaultGlyph />}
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
	}
	const { requestedCapabilities, dispatchSeq } = row;
	const choices = row.selectedCapabilities ?? requestedCapabilities;
	const pairedFiles = choices?.includes("readFiles") && choices.includes("fileTools");
	const checked = choices?.filter(
		(key) =>
			!excluded.includes(key) &&
			(key !== "fileTools" ||
				!requestedCapabilities?.includes("readFiles") ||
				(choices.includes("readFiles") && !excluded.includes("readFiles"))),
	);
	const total = (checked?.length ?? 0) - (pairedFiles && checked?.includes("fileTools") ? 1 : 0);
	const fixedDevice = row.selectFolder || (requestedCapabilities && row.deviceHintId);
	const selectable =
		devices.isError || (row.selectFolder && devices.isPaused)
			? []
			: (devices.data?.items ?? []).filter(
					(device) => device.online && device.supported && (!fixedDevice || device.id === row.deviceHintId),
				);
	const preferred = row.deviceHintId ?? (retry ? row.deviceId : null);
	const sameHostDevice = selectable.find((item) => item.sameHost);
	const device =
		selected === undefined
			? (selectable.find((item) => item.id === preferred) ??
				(!preferred ? (sameHostDevice ?? (selectable.length === 1 ? selectable[0] : undefined)) : undefined))
			: selectable.find((item) => item.id === selected);
	const controls = checked?.some((key) => key === "desktop" || key === "terminal");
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
	const failure = !settled && (actions.confirm.error ?? actions.cancel.error);
	const actionCode = failure instanceof ApiError ? failure.code : null;
	const storedFailure = row.state === "failed" ? row.failure : null;
	const continuationFault = row.state === "granted" && row.continuation === "failed";
	const deviceFault = (showPicker && devices.isError) || (remoteFolder && presence.isError);
	const remoteTarget =
		remoteFolder &&
		!presence.isPending &&
		!presence.isPaused &&
		!presence.isError &&
		!presence.data?.snapshotUnavailable
			? presence.data?.items.find((item) => item.id === row.deviceHintId)
			: undefined;
	const folderOffline = remoteFolder
		? remoteTarget?.status === "offline"
		: row.selectFolder &&
			showPicker &&
			!devices.isPending &&
			!devices.isPaused &&
			!devices.isError &&
			devices.data?.items.some((item) => item.id === row.deviceHintId && item.online === false);
	const storedFault = !failure && row.state === "failed" && !nonFaults.has(storedFailure ?? "");
	const folderFault = row.selectFolder && storedFault;
	const actionFault = failure && !nonFaults.has(actionCode ?? "");
	let faultTitle: string | undefined;
	if (continuationFault) faultTitle = t("connectors.requestResumeFault");
	else if (deviceFault) faultTitle = t("connectors.requestDevicesFault");
	else if (actionFault) faultTitle = t("connectors.requestActionFault");
	else if (folderFault) faultTitle = t("connectors.requestFolderFault");
	else if (storedFault) faultTitle = t("connectors.requestState.failed");

	let statusText =
		row.state === "expired" || row.state === "dispatched" ? t(`connectors.requestState.${row.state}`) : null;
	let failureText: string | null = null;
	const released = row.state === "pending" && (row.dispatchSeq ?? 0) > 0;
	const code = failure ? actionCode : storedFailure;
	if (continuationFault) {
		failureText = row.continuationFailure
			? t(`connectors.requestContinuation.${row.continuationFailure}`)
			: t(actions.resume.error ? "connectors.requestContinueFailed" : "connectors.requestResumeHint");
	} else if (row.selectFolder && !failure && (released || code === "permission_denied")) {
		statusText = t("connectors.requestFolderIncomplete");
	} else if (row.selectFolder && code === "folder_selection_cancelled") {
		statusText = t("connectors.requestFolderSelectionCancelled");
	} else if (code === "folder_permission_denied") {
		failureText = t("connectors.requestFolderPermissionDenied");
	} else if (code === "permission_denied") {
		failureText = t("connectors.requestAccessDenied");
	} else if (code === "device_offline" || code === "disconnected") {
		if (!remoteFolder) failureText = t("connectors.requestDeviceOffline");
	} else if (failure || row.state === "failed") {
		if (code && (ERROR_CODES as readonly string[]).includes(code)) failureText = t(`errors.${code}`);
		else if (folderFault) failureText = t("connectors.requestFolderFaultHint");
		else failureText = t("connectors.requestFailed");
	}
	const Glyph = row.state === "granted" ? Check : row.state === "cancelled" ? X : LockKeyhole;

	function allow(deviceId: string) {
		if (!connectorIds || busy || checked?.length === 0) return;
		let body: ConfirmConnectorRequest;
		if (requestedCapabilities) {
			if (!checked || dispatchSeq === undefined) return;
			body = { deviceId, requestedCapabilities, selectedCapabilities: checked, dispatchSeq };
		} else {
			body = { connectorIds, deviceId, ...(row?.selectFolder ? { selectFolder: true as const } : {}) };
		}
		actions.confirm.mutate(
			{ id, ...body },
			{
				onError: (error) => {
					if (!(error instanceof ApiError)) return;
					if (error.code === "device_offline" || error.code === "device_required") {
						if (!fixedDevice) setSelected(null);
						void devices.refetch();
					}
					if (error.code === "request_changed") void request.refetch();
				},
			},
		);
	}

	let capabilityTitle = t("connectors.requestCardTitle");
	if (deviceName)
		capabilityTitle = t(confirmable ? "connectors.requestComputerTitle" : "connectors.requestComputerReceipt", {
			device: deviceName,
		});
	else if (confirmable) capabilityTitle = t("connectors.requestDevicesTitle");
	const capabilitySummary = choices
		?.filter((key) => !pairedFiles || key !== "fileTools")
		.map((key) =>
			pairedFiles && key === "readFiles"
				? t("connectors.fileAccess.write")
				: t(`connectors.${capabilityNames[key]}.name`),
		)
		.join(" · ");
	const stateText = t(`connectors.requestState.${row.state}`);
	const settledCard = settled && !continuationFault;
	const faultDetail = deviceName ? t("connectors.requestDetail", { reason: deviceName, scope: range }) : range;
	const settledTitle = row.selectFolder
		? t("connectors.requestFolderReceipt")
		: row.deviceName
			? t(`connectors.requestTitle.${scope}`, { device: row.deviceName })
			: t("connectors.requestCardTitle");
	let cardTitle = settledCard ? settledTitle : title;
	let cardDetail = row.selectFolder || settledCard ? range : faultTitle ? faultDetail : detail;
	if (choices) {
		cardTitle = capabilityTitle;
		cardDetail = confirmable ? reason : capabilitySummary;
	}
	let allowLabel = t(retry ? "connectors.requestRetry" : "connectors.requestAllow");
	if (checked) allowLabel = t("connectors.requestComputerAllow", { total });
	if (row.selectFolder)
		allowLabel = t(folderFault ? "connectors.requestFolderReselect" : "connectors.requestFolderChoose");
	return (
		<InteractionCard
			as="div"
			title={
				<DeviceText
					name={deviceName}
					status={device?.online && confirmable ? "online" : undefined}
					text={faultTitle ?? cardTitle}
				/>
			}
			className={
				faultTitle
					? "interaction-card-auth interaction-card-fault"
					: settledCard
						? "interaction-card-settled"
						: "interaction-card-auth"
			}
			label={faultTitle ?? (choices ? capabilityTitle : title)}
			detail={faultTitle && cardDetail && !choices ? <DeviceText name={deviceName} text={cardDetail} /> : cardDetail}
			marker={
				settledCard || continuationFault ? (
					<span className="interaction-card-state-badge">
						<Glyph aria-hidden size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} />
						{stateText}
					</span>
				) : undefined
			}
			markerAside={settledCard}
			glyph={
				faultTitle ? (
					<FaultGlyph />
				) : folderOffline ? (
					<WifiOff aria-hidden size={26} strokeWidth={ICON_STROKE.normal} data-testid="connector-offline-icon" />
				) : row.state === "dispatched" ? (
					<Spinner size="sm" label={t("connectors.requestState.dispatched")} />
				) : (
					<ConnectorArtwork
						id={connectorIds.includes("computer-control") ? "computer" : "local-files"}
						size={settledCard ? 24 : 28}
					/>
				)
			}
		>
			{statusText ? <p className="interaction-card-status">{statusText}</p> : null}
			{failureText && !(showPicker && (devices.isError || (!devices.isPending && !selectable.length))) ? (
				<InlineError>{failureText}</InlineError>
			) : null}
			{remoteFolder ? <RemoteFolderHint row={row} devices={presence} target={remoteTarget} /> : null}
			{showPicker ? (
				devices.isPending && !devices.isPaused ? (
					<LoadingRow label={t("app.loading")} />
				) : devices.isError || !selectable.length ? (
					<InlineError onRetry={() => void devices.refetch()} retryLabel={t("app.retry")}>
						{t(
							devices.isError
								? "connectors.loadFailed"
								: row.selectFolder && !folderOffline
									? "connectors.unavailable"
									: "connectors.requestDeviceOffline",
						)}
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
						<ListGroup appearance="plain">
							{selectable.map((item) => (
								<ListOption
									key={item.id}
									name={deviceChoice}
									value={item.id}
									title={item.name}
									titleContent={
										<DeviceReference embedded name={item.name} status={item.online ? "online" : "offline"} />
									}
									trailing={item.sameHost ? <Badge tone="accent">{t("connectors.requestSameHostBadge")}</Badge> : null}
									disabled={busy}
									checked={device?.id === item.id}
									onSelect={() => {
										setPicking(true);
										setSelected(item.id);
									}}
								/>
							))}
						</ListGroup>
					</fieldset>
				)
			) : null}
			{confirmable && choices && checked ? (
				<>
					<fieldset disabled={busy} className="interaction-card-choices" aria-label={t("connectors.requestCardTitle")}>
						<ul className="interaction-card-choices">
							{choices.map((key) => {
								if (pairedFiles && key === "fileTools") return null;
								if (pairedFiles && key === "readFiles")
									return (
										<li key={key} className="interaction-card-choice">
											<div className="w-full min-w-0">
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="font-medium">{t("connectors.fileAccess.name")}</span>
													<FileAccessSelect
														disabled={busy}
														value={
															checked.includes("fileTools") ? "write" : checked.includes("readFiles") ? "read" : "off"
														}
														onChange={(value) =>
															setExcluded((previous) => {
																const next: ConnectorRequestCapability[] = previous.filter(
																	(item) => item !== "readFiles" && item !== "fileTools",
																);
																if (value !== "write") next.push("fileTools");
																if (value === "off") next.push("readFiles");
																return next;
															})
														}
													/>
												</div>
												<span className="block text-caption font-normal text-[var(--color-text-secondary)]">
													{t(
														checked.includes("fileTools")
															? "connectors.fileAccess.writeHint"
															: checked.includes("readFiles")
																? "connectors.fileAccess.readHint"
																: "connectors.fileAccess.offHint",
													)}
												</span>
											</div>
										</li>
									);
								const name = t(`connectors.${capabilityNames[key]}.name`);
								const description =
									key === "readFiles"
										? t("connectors.readScope")
										: key === "fileTools"
											? t("connectors.fileAccess.addWrite")
											: t(`connectors.${key}.description`);
								const enabled = checked.includes(key);
								return (
									<PermissionChoice
										key={key}
										title={name}
										subtitle={description}
										disabled={busy}
										checked={enabled}
										onSelect={() =>
											setExcluded((previous) =>
												enabled ? [...previous, key] : previous.filter((item) => item !== key),
											)
										}
									/>
								);
							})}
						</ul>
					</fieldset>
					<p className="interaction-card-status">
						{t(controls ? "connectors.requestComputerControls" : "connectors.requestComputerDuration")}
					</p>
				</>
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
							disabled={actions.cancel.isPending || checked?.length === 0}
							onClick={() => allow(device.id)}
						>
							{allowLabel}
						</Button>
					) : null}
					{canResume ? (
						<Button loading={actions.resume.isPending} onClick={() => actions.resume.mutate(id)}>
							{t("connectors.requestContinue")}
						</Button>
					) : null}
				</InteractionCardActions>
			) : null}
		</InteractionCard>
	);
}
