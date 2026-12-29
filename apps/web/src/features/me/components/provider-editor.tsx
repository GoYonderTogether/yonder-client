import type {
	DeviceSummary,
	Provider,
	ProviderModelMetadata,
	ProviderProtocol,
	ProviderTransport,
} from "@yonder/protocol";
import { Button, Field, FormFooter, InlineCard, PasswordField, SelectField, TextField } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type CustomHeaderRow, parseCustomHeaders } from "./provider-custom-headers.tsx";
import { ProviderEditorAdvanced, supportsDesktop } from "./provider-editor-advanced.tsx";
import {
	CLOUD_PROVIDER,
	isDeviceProviderAddress,
	isHttpsAddress,
	isLoopbackProviderAddress,
	localProviderBinding,
	namesFrom,
	normalise,
	type ProviderAddFailure,
	type ProviderPreset,
	type RegisterLocalProviderEndpoint,
	useDeviceBinding,
} from "./provider-helpers.ts";
import { ModelPickerDialog } from "./provider-model-picker-dialog.tsx";
import {
	type ModelSlot,
	newSlot,
	PROTOCOL_EXAMPLES,
	PROTOCOL_OPTIONS,
	slotsFromProvider,
} from "./provider-model-slots.ts";
import { ProviderModelSlots } from "./provider-model-slots.tsx";
import { ProviderPresetPicker } from "./provider-preset-picker.tsx";
import { useProviderSubmit } from "./provider-submit.ts";

function cloudOrigin(url: string) {
	return URL.canParse(url) ? new URL(url).origin : null;
}

function presetSlots(models = "") {
	const ids = models
		.split(",")
		.map((id) => id.trim())
		.filter(Boolean);
	return ids.length ? slotsFromProvider(ids, undefined, undefined) : [newSlot()];
}

/** A preset predating the four-protocol release may name a wire by its old name. */
export function presetProtocol(
	value: ProviderProtocol | "openai" | "anthropic" | undefined,
): ProviderProtocol | undefined {
	if (!value) return undefined;
	if (value === "openai") return "openai-chat" as const;
	if (value === "anthropic") return "anthropic-messages" as const;
	return value;
}

const settingRow = "flex min-h-[var(--control-md)] min-w-0 items-center gap-[var(--spacing-2)]";
const settingLabel = "w-[5.5rem] shrink-0 text-caption font-medium text-[var(--color-text-secondary)]";

export function ProviderEditor({
	provider,
	preset,
	onDirtyChange,
	onDone,
	onAddFailure,
	devices = [],
	registerEndpoint,
}: {
	provider?: Provider;
	preset?: ProviderPreset;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
	onDone: () => void;
	onAddFailure?: ProviderAddFailure | undefined;
	devices?: readonly DeviceSummary[] | undefined;
	registerEndpoint?: RegisterLocalProviderEndpoint | undefined;
}) {
	const { t } = useTranslation();
	const currentTarget = localProviderBinding(provider);
	const initialTarget = currentTarget ?? preset?.target;
	const localDefault =
		!provider && !initialTarget && preset?.id !== "copy" && registerEndpoint
			? devices.find((candidate) => candidate.current && candidate.status === "online" && supportsDesktop(candidate))
			: undefined;
	const [deviceId, setDeviceId] = useState(initialTarget?.deviceId ?? localDefault?.id ?? CLOUD_PROVIDER);
	const [endpointId, setEndpointId] = useState(initialTarget?.endpointId ?? "");
	const [localUrl, setLocalUrl] = useState(localDefault ? (preset?.baseUrl ?? "") : "");
	// A provider on a device may also keep a cloud address: a run tries the cloud first and falls
	// back to the device, which is what makes an unreachable server survive a working Mac.
	const [alsoCloud, setAlsoCloud] = useState<boolean>(() =>
		Boolean(provider?.transports?.includes("device") && provider.transports.includes("cloud")),
	);
	const [localKey, setLocalKey] = useState("");
	const [headerRows, setHeaderRows] = useState<CustomHeaderRow[]>([]);
	const parsedHeaders = parseCustomHeaders(headerRows);
	const [protocol, setProtocol] = useState<ProviderProtocol>(
		presetProtocol(provider?.protocol) ?? presetProtocol(preset?.protocol) ?? "openai-chat",
	);
	const [name, setName] = useState(provider?.name ?? preset?.name ?? "");
	const [note, setNote] = useState(provider?.note ?? preset?.note ?? "");
	const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? preset?.baseUrl ?? "");
	const [slots, setSlots] = useState<ModelSlot[]>(() =>
		provider
			? slotsFromProvider(provider.models, provider.metadata, namesFrom(provider.metadata), provider.disabledModels)
			: presetSlots(preset?.models),
	);
	const [cloudKey, setCloudKey] = useState<{ value: string; origin: string | null } | null>(null);
	const apiKey = cloudKey?.value ?? "";
	const [replacing, setReplacing] = useState(!provider?.keyConfigured);
	const [error, setError] = useState<string | null>(null);
	const [available, setAvailable] = useState<string[]>([]);
	const [metadata, setMetadata] = useState<Record<string, ProviderModelMetadata>>({});
	const [selectedPreset, setSelectedPreset] = useState(preset);
	const [pickerOpen, setPickerOpen] = useState(false);
	const version = useRef(0);
	const nextVersion = () => ++version.current;

	const onDevice = deviceId !== CLOUD_PROVIDER;
	const device = onDevice ? devices.find(({ id }) => id === deviceId) : undefined;
	const canRegister = !!(registerEndpoint && device?.current && supportsDesktop(device));
	const fixedDeviceProtocol = currentTarget ? presetProtocol(provider?.protocol) : undefined;
	const known = device?.modelEndpoints ?? [];
	// New providers on this desktop take a new local address, never a saved endpoint choice.
	const selectedEndpointId = canRegister && !currentTarget ? "" : endpointId;
	const selectedProtocol = presetProtocol(known.find((item) => item.endpointId === selectedEndpointId)?.protocol);
	// An approved address speaks its registered wire; only a new address takes the form's choice.
	const deviceProtocol: ProviderProtocol = fixedDeviceProtocol ?? selectedProtocol ?? protocol;
	const binding = useDeviceBinding({
		deviceId,
		device,
		endpointId: selectedEndpointId,
		localUrl,
		localKey,
		localHeaders: parsedHeaders.headers,
		deviceProtocol,
		canRegister,
		canSetLocalKey: canRegister,
		registerEndpoint,
		version: version.current,
	});
	const { endpoint, addEndpoint } = binding;
	// Changing the destination invalidates the stored key: it was entered for another address or wire.
	const destinationChanged = Boolean(
		provider &&
			(normalise(baseUrl) !== normalise(provider.baseUrl) || deviceProtocol !== presetProtocol(provider.protocol)),
	);
	const needsKey = !onDevice && (replacing || destinationChanged);
	const [cloudFirst, setCloudFirst] = useState(provider?.transports?.[0] !== "device" || !alsoCloud);
	const dual = onDevice && alsoCloud;
	const needsCloudKey = dual && (replacing || destinationChanged);
	const discoverOnDevice = onDevice && !(dual && cloudFirst);
	const canSetLocalKey = canRegister && (addEndpoint || Boolean(endpoint));
	const targetReady = Boolean(endpoint || (addEndpoint && isDeviceProviderAddress(localUrl)));

	const hasHeaders = headerRows.some((row) => row.name.trim() || row.value.trim());
	const [advanced, setAdvanced] = useState(onDevice || alsoCloud || Boolean(note.trim()) || hasHeaders);
	// Freshly generated row keys are presentation only, including when switching back to Custom.
	const models = slots.map(({ key, enabled = true, ...slot }) => ({ ...slot, enabled }));
	const draft = JSON.stringify({
		name,
		note,
		baseUrl,
		protocol,
		deviceId,
		endpointId,
		localUrl,
		models,
		alsoCloud,
		cloudFirst,
	});
	const original = useRef(draft);
	const dirty = Boolean(apiKey || localKey || hasHeaders) || draft !== original.current;
	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});
	const [testing, setTesting] = useState<string | null>(null);
	const { discover, save, test, fetching, saving } = useProviderSubmit({
		provider,
		baseUrl,
		deviceProtocol,
		slots,
		onAddFailure,
		onDone,
		setError,
		setAvailable: (models) => {
			setAvailable([...new Set(models)]);
			setPickerOpen(models.length > 0);
		},
		setMetadata,
		version,
		nextVersion,
	});

	const saveDisabled = fetching || saving || Boolean(provider && !dirty);

	function resetDiscovery() {
		setResults({});
		nextVersion();
		setAvailable([]);
		setMetadata({});
		setError(null);
		binding.reset();
	}

	function changeCloudUrl(url: string) {
		setBaseUrl(url);
		// Keep the key bound through incomplete edits, including A → empty → B.
		const origin = cloudOrigin(url);
		if (provider || (origin && cloudKey?.origin && origin !== cloudKey.origin)) setCloudKey(null);
		else if (cloudKey && !cloudKey.origin && origin) setCloudKey({ ...cloudKey, origin });
		resetDiscovery();
	}

	function changeSlots(next: ModelSlot[]) {
		setSlots(next);
		setResults({});
		setError(null);
		nextVersion();
	}

	// Custom request headers can carry credentials for one address and protocol.
	function clearLocalCredentials() {
		setLocalKey("");
		setHeaderRows([]);
	}

	function choosePreset(next: ProviderPreset) {
		setSelectedPreset(next);
		setName(next.name);
		setBaseUrl(next.baseUrl);
		setLocalUrl(onDevice ? next.baseUrl : "");
		setProtocol(presetProtocol(next.protocol) ?? "openai-chat");
		setSlots(presetSlots(next.models));
		clearLocalCredentials();
		setCloudKey(null);
		resetDiscovery();
	}

	// Never carry a device key or address into a cloud request, including after a location change.
	function chooseLocation(value: string) {
		if ((!onDevice || dual) && isLoopbackProviderAddress(baseUrl)) {
			setLocalUrl(baseUrl);
			setBaseUrl("");
		}
		clearLocalCredentials();
		setCloudKey(null);
		setAlsoCloud(false);
		setDeviceId(value);
		setEndpointId("");
		resetDiscovery();
	}

	async function startDiscover() {
		if (discoverOnDevice && parsedHeaders.invalid) {
			setAdvanced(true);
			setError(t("models.invalidHeader"));
			return;
		}
		if (discoverOnDevice ? !targetReady || device?.status !== "online" : !isHttpsAddress(baseUrl)) {
			if (dual || isLoopbackProviderAddress(baseUrl)) setAdvanced(true);
			setError(
				t(
					discoverOnDevice
						? "models.deviceUnavailable"
						: isLoopbackProviderAddress(baseUrl)
							? "models.chooseDevice"
							: "models.invalidUrl",
				),
			);
			return;
		}
		const requestedVersion = version.current;
		const target = discoverOnDevice ? await binding.resolveTarget(requestedVersion).catch(() => null) : null;
		if (version.current !== requestedVersion) return;
		if (discoverOnDevice && !target) {
			setError(t("models.deviceUnavailable"));
			return;
		}
		await discover(target, discoverOnDevice ? "" : apiKey.trim());
	}

	async function startSave(event: React.FormEvent) {
		event.preventDefault();
		if (saveDisabled) return;
		if ((!onDevice || dual) && isLoopbackProviderAddress(baseUrl)) {
			setAdvanced(true);
			setError(t("models.chooseDevice"));
			return;
		}
		if (onDevice && parsedHeaders.invalid) {
			setAdvanced(true);
			setError(t("models.invalidHeader"));
			return;
		}
		if (!name.trim()) {
			setError(t("models.invalid"));
			return;
		}
		if (onDevice && !targetReady) {
			setError(t("models.deviceUnavailable"));
			return;
		}
		if ((!onDevice || dual) && !isHttpsAddress(baseUrl)) {
			if (dual) setAdvanced(true);
			setError(t("models.invalidUrl"));
			return;
		}
		if ((needsKey || needsCloudKey) && !apiKey.trim()) {
			if (dual) setAdvanced(true);
			setError(t("models.invalid"));
			return;
		}
		const requestedVersion = version.current;
		const target = onDevice ? await binding.resolveTarget(requestedVersion).catch(() => null) : null;
		if (version.current !== requestedVersion) return;
		if (onDevice && !target) {
			setError(t("models.deviceUnavailable"));
			return;
		}
		const transports: ProviderTransport[] = !onDevice
			? ["cloud"]
			: !dual
				? ["device"]
				: cloudFirst
					? ["cloud", "device"]
					: ["device", "cloud"];
		await save(target, apiKey.trim(), { name, note, transports });
	}

	function keySetting(kind: "device" | "cloud" | "dual-cloud") {
		const cloud = kind === "dual-cloud";
		const required = cloud ? needsCloudKey : needsKey;
		const label = t(cloud ? "models.cloudKey" : "models.apiKey");
		const id = cloud ? "dual-cloud-key" : "provider-key";
		if (kind !== "device" && !required)
			return (
				<div className={settingRow}>
					<span className={settingLabel}>{label}</span>
					<span className="flex-1 text-body">{t("models.keySaved")}</span>
					<Button
						variant="link"
						size="sm"
						disabled={saving}
						onClick={() => {
							setReplacing(true);
							resetDiscovery();
						}}
					>
						{t("models.replaceKey")}
					</Button>
				</div>
			);
		const local = kind === "device";
		return (
			<Field inline label={label} htmlFor={id} requiredMark={required}>
				<div className="flex min-w-0 items-center gap-[var(--spacing-2)]">
					<PasswordField
						id={id}
						appearance="inline"
						className="flex-1"
						aria-label={label}
						value={local ? localKey : apiKey}
						disabled={saving}
						onChange={(event) => {
							const value = event.target.value;
							if (local) setLocalKey(value);
							else setCloudKey(value ? { value, origin: cloudKey?.origin ?? cloudOrigin(baseUrl) } : null);
							resetDiscovery();
						}}
						showLabel={t("models.showKey")}
						hideLabel={t("models.hideKey")}
						autoComplete="off"
						autoCapitalize="off"
						required={required}
					/>
					{!cloud && selectedPreset?.keyUrl ? (
						<a
							className="inline-flex shrink-0 cursor-pointer items-center gap-[var(--spacing-1)] text-caption text-[var(--color-accent-text)] hover:underline"
							href={selectedPreset.keyUrl}
							target="_blank"
							rel="noreferrer"
						>
							{t("models.getKey")} <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
						</a>
					) : null}
				</div>
			</Field>
		);
	}

	return (
		<form
			noValidate
			onSubmit={(event) => void startSave(event)}
			className="flex min-w-0 flex-col gap-[var(--spacing-8)]"
		>
			<div className="flex min-w-0 flex-col items-start gap-[var(--spacing-3)]">
				{!provider && preset?.id !== "copy" && (
					<ProviderPresetPicker
						dirty={dirty}
						value={selectedPreset?.id ?? "custom"}
						onChange={choosePreset}
						disabled={saving}
					/>
				)}
				<InlineCard aria-label={t("models.connectionTitle")} className="w-full">
					<TextField
						inline
						label={t("models.name")}
						value={name}
						onChange={(event) => {
							setName(event.target.value);
							setError(null);
						}}
						required
						disabled={saving}
					/>
					{onDevice && !addEndpoint ? (
						<SelectField
							inline
							label={t("models.baseUrl")}
							requiredMark
							disabled={saving || !!currentTarget}
							value={selectedEndpointId}
							onChange={(value) => {
								setEndpointId(value);
								clearLocalCredentials();
								setCloudKey(null);
								resetDiscovery();
							}}
							options={[
								{ value: "", label: t("models.chooseEndpoint") },
								...known.map((entry) => ({ value: entry.endpointId, label: entry.label })),
								...(selectedEndpointId && !endpoint
									? [{ value: selectedEndpointId, label: t("models.deviceUnavailable") }]
									: []),
							]}
						/>
					) : (
						<TextField
							inline
							label={t("models.baseUrl")}
							type="url"
							value={onDevice ? localUrl : baseUrl}
							onChange={(event) => {
								if (onDevice) {
									clearLocalCredentials();
									setLocalUrl(event.target.value);
									resetDiscovery();
								} else changeCloudUrl(event.target.value);
							}}
							placeholder={PROTOCOL_EXAMPLES[onDevice ? deviceProtocol : protocol].placeholder}
							title={onDevice ? undefined : t("models.baseUrlHint", { path: PROTOCOL_EXAMPLES[protocol].path })}
							required
							disabled={saving}
						/>
					)}

					<SelectField
						inline
						label={t("models.protocol")}
						value={onDevice ? deviceProtocol : protocol}
						disabled={saving || (onDevice && (Boolean(endpoint) || Boolean(fixedDeviceProtocol)))}
						onChange={(value) => {
							clearLocalCredentials();
							setCloudKey(null);
							setProtocol(value as ProviderProtocol);
							resetDiscovery();
						}}
						options={PROTOCOL_OPTIONS.map((value) => ({ value, label: t(`models.protocolName.${value}`) }))}
					/>

					{!onDevice ? keySetting("cloud") : canSetLocalKey ? keySetting("device") : null}
				</InlineCard>
			</div>

			<ProviderModelSlots
				dirty={dirty}
				slots={slots}
				available={available}
				disabled={saving}
				testing={testing}
				errorOf={(key) => (testing === key ? undefined : results[key])}
				fetching={fetching}
				canFetch={
					!saving &&
					// A device can be asked over its own wire; a cloud address needs a usable one.
					(discoverOnDevice
						? targetReady && device?.status === "online"
						: Boolean(baseUrl.trim()) &&
							(!(needsKey || needsCloudKey) || Boolean(apiKey.trim()) || isLoopbackProviderAddress(baseUrl)))
				}
				onFetch={() => void startDiscover()}
				onOpenPicker={() => setPickerOpen(true)}
				onChange={changeSlots}
				onTest={(slot) => {
					const model = slot.id.trim();
					if (!model) return;
					if (dirty) {
						setResults((current) => ({ ...current, [slot.key]: { ok: false, message: t("models.testSaveFirst") } }));
						return;
					}
					const requestedVersion = version.current;
					setTesting(slot.key);
					void test(model).then((result) => {
						if (requestedVersion === version.current) setResults((current) => ({ ...current, [slot.key]: result }));
						setTesting(null);
					});
				}}
			/>

			<ProviderEditorAdvanced
				expanded={advanced}
				onToggle={() => setAdvanced(!advanced)}
				saving={saving}
				deviceId={deviceId}
				devices={devices}
				canRegister={Boolean(registerEndpoint)}
				onLocation={provider ? undefined : chooseLocation}
				requiresDevice={!onDevice && isLoopbackProviderAddress(baseUrl)}
				alsoCloud={dual}
				onAlsoCloud={(enabled) => {
					setAlsoCloud(enabled);
					setCloudKey(null);
					resetDiscovery();
				}}
				note={note}
				onNote={(value) => {
					setNote(value);
					setError(null);
				}}
				headers={headerRows}
				onHeaders={
					onDevice && canRegister
						? (next) => {
								setHeaderRows(next);
								resetDiscovery();
							}
						: undefined
				}
				cloudKey={dual ? keySetting("dual-cloud") : null}
				cloudUrl={baseUrl}
				onCloudUrl={changeCloudUrl}
				cloudFirst={cloudFirst}
				onCloudFirst={(first) => {
					setCloudFirst(first);
					resetDiscovery();
				}}
			/>

			<div className="sticky bottom-0 z-10 bg-[var(--color-bg-page)] pb-[var(--spacing-2)]">
				<FormFooter>
					{error ? (
						<p role="alert" className="min-w-0 break-words text-caption sm:me-auto text-[var(--color-danger)]">
							{error}
						</p>
					) : null}
					<Button type="submit" variant="primary" disabled={saveDisabled} loading={saving}>
						{t("app.save")}
					</Button>
				</FormFooter>
			</div>

			{pickerOpen && (
				<ModelPickerDialog
					open={pickerOpen}
					onClose={() => setPickerOpen(false)}
					available={available}
					metadata={metadata}
					slots={slots}
					onApply={changeSlots}
				/>
			)}
		</form>
	);
}
