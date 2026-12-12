import type {
	DeviceSummary,
	Provider,
	ProviderModelMetadata,
	ProviderProtocol,
	ProviderTransport,
} from "@yonder/protocol";
import {
	Button,
	Checkbox,
	Field,
	FormFooter,
	FormSection,
	PasswordField,
	SelectField,
	TextAreaField,
	TextField,
} from "@yonder/ui-components";
import { DiscardChangesDialog } from "@yonder/ui-shell";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProviderReferences, ProviderTryOut } from "./provider-detail-sections.tsx";
import {
	CLOUD_PROVIDER,
	isDeviceProviderAddress,
	isHttpsAddress,
	isLoopbackProviderAddress,
	localProviderBinding,
	type NativeProviderBinding,
	namesFrom,
	normalise,
	type ProviderAddFailure,
	providerDeviceLabel,
	type RegisterLocalProviderEndpoint,
	useDeviceBinding,
} from "./provider-helpers.ts";
import { ModelPickerDialog } from "./provider-model-picker-dialog.tsx";
import {
	discoveredSlot,
	type ModelSlot,
	newSlot,
	PROTOCOL_EXAMPLES,
	PROTOCOL_OPTIONS,
	slotsFromProvider,
} from "./provider-model-slots.ts";
import { ProviderModelSlots } from "./provider-model-slots.tsx";
import { useProviderSubmit } from "./provider-submit.ts";

export interface ProviderPreset {
	id: string;
	name: string;
	baseUrl: string;
	models: string;
	keyUrl: string | null;
	protocol?: ProviderProtocol | "openai" | "anthropic";
	target?: NativeProviderBinding | undefined;
	note?: string | null;
	website?: string | null;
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

export function ProviderEditor({
	provider,
	preset,
	onChangePreset,
	onDirtyChange,
	onDone,
	onAddFailure,
	devices = [],
	registerEndpoint,
}: {
	provider?: Provider;
	preset?: ProviderPreset;
	onChangePreset?: () => void;
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
	onDone: () => void;
	onAddFailure?: ProviderAddFailure | undefined;
	devices?: readonly DeviceSummary[] | undefined;
	registerEndpoint?: RegisterLocalProviderEndpoint | undefined;
}) {
	const { t, i18n } = useTranslation();
	const currentTarget = localProviderBinding(provider);
	const initialTarget = currentTarget ?? preset?.target;
	const [deviceId, setDeviceId] = useState(initialTarget?.deviceId ?? CLOUD_PROVIDER);
	const [endpointId, setEndpointId] = useState(initialTarget?.endpointId ?? "");
	const [localUrl, setLocalUrl] = useState("");
	// A provider on a device may also keep a cloud address: a run tries the cloud first and falls
	// back to the device, which is what makes an unreachable server survive a working Mac.
	const [alsoCloud, setAlsoCloud] = useState<boolean>(() =>
		Boolean(provider?.transports?.includes("device") && provider.transports.includes("cloud")),
	);
	const [localKey, setLocalKey] = useState("");
	const [protocol, setProtocol] = useState<ProviderProtocol>(
		presetProtocol(provider?.protocol) ?? presetProtocol(preset?.protocol) ?? "openai-chat",
	);
	const [name, setName] = useState(provider?.name ?? preset?.name ?? "");
	const [note, setNote] = useState(provider?.note ?? preset?.note ?? "");
	const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? preset?.baseUrl ?? "");
	const [slots, setSlots] = useState<ModelSlot[]>(() => {
		if (provider)
			return slotsFromProvider(
				provider.models,
				provider.metadata,
				namesFrom(provider.metadata),
				provider.disabledModels,
			);
		const ids = (preset?.models ?? "")
			.split(",")
			.map((id) => id.trim())
			.filter(Boolean);
		return ids.length ? slotsFromProvider(ids, undefined, undefined) : [newSlot()];
	});
	const [apiKey, setApiKey] = useState("");
	const [replacing, setReplacing] = useState(!provider?.keyConfigured);
	const [error, setError] = useState<string | null>(null);
	const [available, setAvailable] = useState<string[]>([]);
	const [metadata, setMetadata] = useState<Record<string, ProviderModelMetadata>>({});
	const [confirmPreset, setConfirmPreset] = useState(false);
	const [pickerOpen, setPickerOpen] = useState(false);
	const version = useRef(0);
	const nextVersion = () => ++version.current;

	const onDevice = deviceId !== CLOUD_PROVIDER;
	const device = onDevice ? devices.find(({ id }) => id === deviceId) : undefined;
	const supportsDesktop = (candidate: DeviceSummary) => ["macos", "windows", "linux"].includes(candidate.platform);
	const canRegister = !!(registerEndpoint && device?.current && supportsDesktop(device));
	const fixedDeviceProtocol = currentTarget ? presetProtocol(provider?.protocol) : undefined;
	const known = device?.modelEndpoints ?? [];
	// New providers on this desktop take a new local address, never a saved endpoint choice.
	const selectedEndpointId = canRegister && !currentTarget ? "" : endpointId;
	const selectedProtocol = presetProtocol(known.find((item) => item.endpointId === selectedEndpointId)?.protocol);
	// An approved address speaks its registered wire; only a new address takes the form's choice.
	const deviceProtocol: ProviderProtocol = fixedDeviceProtocol ?? selectedProtocol ?? protocol;
	// The one address field serves both origins: on a device it is the device's own address.
	const deviceAddress = localUrl || (onDevice ? baseUrl : "");
	const binding = useDeviceBinding({
		deviceId,
		device,
		endpointId: selectedEndpointId,
		localUrl: deviceAddress,
		localKey,
		deviceProtocol,
		canRegister,
		canSetLocalKey: canRegister,
		registerEndpoint,
		version: version.current,
	});
	const { endpoint, addEndpoint } = binding;
	// Changing the destination invalidates the stored key: it was entered for another address or wire.
	const destinationChanged = Boolean(
		provider && (normalise(baseUrl) !== normalise(provider.baseUrl) || protocol !== presetProtocol(provider.protocol)),
	);
	const needsKey = !onDevice && (replacing || destinationChanged || Boolean(currentTarget));
	const canSetLocalKey = canRegister && (addEndpoint || Boolean(endpoint));
	const targetReady = Boolean(endpoint || (addEndpoint && isDeviceProviderAddress(deviceAddress)));

	const locationOptions = [
		{ value: CLOUD_PROVIDER, label: t("models.cloud") },
		...devices
			.filter(
				(candidate) =>
					supportsDesktop(candidate) &&
					(candidate.id === deviceId || candidate.modelEndpoints?.length || (registerEndpoint && candidate.current)),
			)
			.map((candidate) => ({
				value: candidate.id,
				label: providerDeviceLabel(candidate, t, i18n.resolvedLanguage ?? i18n.language),
			})),
		...(onDevice && !device ? [{ value: deviceId, label: t("models.deviceUnavailable") }] : []),
	];

	const original = useRef(
		JSON.stringify({ name, note, baseUrl, protocol, deviceId, endpointId, localUrl, slots, alsoCloud }),
	);
	const dirty =
		Boolean(apiKey || localKey) ||
		JSON.stringify({ name, note, baseUrl, protocol, deviceId, endpointId, localUrl, slots, alsoCloud }) !==
			original.current;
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
		setAvailable,
		setMetadata,
		version,
		nextVersion,
	});

	// Discovery's answer fills the rows it names; a row the person is still typing is kept as it is.
	useEffect(() => {
		if (!available.length) return;
		setSlots((current) => {
			const named = new Set(available);
			const previous = new Map(current.map((slot) => [slot.id.trim(), slot]));
			const kept = current.filter((slot) => !slot.id.trim() || !named.has(slot.id.trim()));
			// Each discovered model arrives filled in: display name, window and levels from its family,
			// with whatever the endpoint declared taking precedence.
			const fresh = available.map((id) => {
				const next = discoveredSlot(id, metadata[id]);
				const existing = previous.get(id);
				return existing ? { ...next, key: existing.key, efforts: existing.efforts } : next;
			});
			return fresh.length || kept.length ? [...fresh, ...kept] : current;
		});
	}, [available, metadata]);

	function resetDiscovery() {
		nextVersion();
		setAvailable([]);
		setMetadata({});
		setError(null);
		binding.reset();
	}
	/**
	 * A device change starts a new destination. An address the person typed on the cloud form carries
	 * over when it is a loopback address, because that is exactly the local gateway they meant.
	 */
	function chooseLocation(value: string) {
		// Choosing where the call runs never throws away what the person already typed.
		const address = onDevice ? localUrl : baseUrl;
		const key = onDevice ? localKey : apiKey;
		setDeviceId(value);
		setEndpointId("");
		setLocalKey(key);
		setApiKey(key);
		setLocalUrl(address);
		setBaseUrl(address);
		resetDiscovery();
	}

	async function startDiscover() {
		if (onDevice ? !targetReady || device?.status !== "online" : !isHttpsAddress(baseUrl)) {
			setError(
				t(
					onDevice
						? "models.deviceUnavailable"
						: isLoopbackProviderAddress(baseUrl)
							? "models.chooseDevice"
							: "models.invalidUrl",
				),
			);
			return;
		}
		const requestedVersion = version.current;
		const target = onDevice ? await binding.resolveTarget(requestedVersion).catch(() => null) : null;
		if (version.current !== requestedVersion) return;
		if (onDevice && !target) {
			setError(t("models.deviceUnavailable"));
			return;
		}
		await discover(target, onDevice ? "" : apiKey.trim());
	}

	async function startSave(event: React.FormEvent) {
		event.preventDefault();
		if (!onDevice && isLoopbackProviderAddress(baseUrl)) {
			setError(t("models.chooseDevice"));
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
		if (!onDevice && !isHttpsAddress(baseUrl)) {
			setError(t("models.invalidUrl"));
			return;
		}
		if (needsKey && !apiKey.trim()) {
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
		const transports: ProviderTransport[] = onDevice ? (alsoCloud ? ["cloud", "device"] : ["device"]) : ["cloud"];
		// A dual provider needs a public address for its cloud channel; a loopback one stays the
		// device's address and is not sent as the cloud address.
		const cloudAddress = onDevice && !isHttpsAddress(baseUrl) ? localUrl : baseUrl;
		await save(target, apiKey.trim(), { name, note, protocol, transports, address: cloudAddress });
	}

	return (
		<form noValidate onSubmit={(event) => void startSave(event)} className="flex flex-col gap-[var(--spacing-4)]">
			{preset ? (
				<div className="flex items-center justify-between gap-[var(--spacing-2)] text-body">
					<span>{preset.name || t("models.custom")}</span>
					{onChangePreset ? (
						<Button
							variant="link"
							size="sm"
							onClick={() => {
								if (dirty) setConfirmPreset(true);
								else onChangePreset();
							}}
						>
							{t("models.chooseAgain")}
						</Button>
					) : null}
				</div>
			) : null}

			<FormSection>
				<TextField
					label={t("models.name")}
					value={name}
					onChange={(event) => setName(event.target.value)}
					required
					requiredMark
					disabled={saving}
				/>
				{/* The provider's own note: prose, so a textarea with its own 500-character count. */}
				<TextAreaField
					label={t("models.note")}
					value={note}
					onChange={(event) => setNote(event.target.value)}
					placeholder={t("models.noteHint")}
					maxLength={500}
					disabled={saving}
				/>

				{/* Where the call runs and where it is sent belong together: one address, two origins. */}
				<div className="grid gap-[var(--spacing-2)] sm:grid-cols-2">
					{locationOptions.length > 1 || isLoopbackProviderAddress(baseUrl) ? (
						<SelectField
							label={t("models.location")}
							value={deviceId}
							options={locationOptions}
							onChange={chooseLocation}
							disabled={saving || !!provider}
							requiredMark={!onDevice && isLoopbackProviderAddress(baseUrl)}
						/>
					) : null}
					{onDevice ? (
						<Checkbox checked={alsoCloud} disabled={saving} onChange={(e) => setAlsoCloud(e.target.checked)}>
							{t("models.alsoCloud")}
						</Checkbox>
					) : null}
					{onDevice && !addEndpoint ? (
						<SelectField
							label={t("models.baseUrl")}
							requiredMark
							disabled={saving || !!currentTarget}
							value={selectedEndpointId}
							onChange={(value) => {
								setEndpointId(value);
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
							label={t("models.baseUrl")}
							type="url"
							value={onDevice ? localUrl : baseUrl}
							onChange={(event) => {
								if (onDevice) {
									setLocalUrl(event.target.value);
								} else setBaseUrl(event.target.value);
								resetDiscovery();
							}}
							placeholder={PROTOCOL_EXAMPLES[onDevice ? deviceProtocol : protocol].placeholder}
							hint={onDevice ? undefined : t("models.baseUrlHint", { path: PROTOCOL_EXAMPLES[protocol].path })}
							required
							requiredMark
							disabled={saving}
						/>
					)}
				</div>

				<SelectField
					label={t("models.protocol")}
					value={onDevice ? deviceProtocol : protocol}
					disabled={saving || (onDevice && (Boolean(endpoint) || Boolean(fixedDeviceProtocol)))}
					onChange={(value) => {
						setProtocol(value as ProviderProtocol);
						resetDiscovery();
					}}
					hint={onDevice ? undefined : t("models.protocolHint")}
					options={PROTOCOL_OPTIONS.map((value) => ({ value, label: t(`models.protocolName.${value}`) }))}
				/>

				{canSetLocalKey || needsKey ? (
					<Field
						label={t("models.apiKey")}
						htmlFor="provider-key"
						requiredMark={needsKey}
						action={
							!onDevice && preset?.keyUrl ? (
								<a
									className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-accent-text)] underline"
									href={preset.keyUrl}
									target="_blank"
									rel="noreferrer"
								>
									{t("models.getKey")} <ExternalLink size={12} aria-hidden="true" />
								</a>
							) : undefined
						}
					>
						<PasswordField
							id="provider-key"
							aria-label={t("models.apiKey")}
							value={onDevice ? localKey : apiKey}
							disabled={saving}
							onChange={(event) => {
								if (onDevice) setLocalKey(event.target.value);
								else setApiKey(event.target.value);
								resetDiscovery();
							}}
							showLabel={t("models.showKey")}
							hideLabel={t("models.hideKey")}
							autoComplete="off"
							autoCapitalize="off"
							required={needsKey}
						/>
					</Field>
				) : !onDevice ? (
					<div className="flex items-center justify-between">
						<span className="text-caption text-[var(--color-text-secondary)]">
							{t("models.apiKey")} · {t("models.keySaved")}
						</span>
						<Button variant="link" size="sm" onClick={() => setReplacing(true)}>
							{t("models.replaceKey")}
						</Button>
					</div>
				) : null}
			</FormSection>

			<FormSection title={t("models.modelsTitle")}>
				<ProviderModelSlots
					slots={slots}
					available={available}
					disabled={saving}
					testing={testing}
					errorOf={(key) => results[key]}
					fetching={fetching}
					canFetch={
						!saving &&
						// A device can be asked over its own wire; a cloud address needs a usable one.
						(onDevice
							? targetReady && device?.status === "online"
							: Boolean(baseUrl.trim()) && (!needsKey || Boolean(apiKey.trim()) || isLoopbackProviderAddress(baseUrl)))
					}
					onFetch={() => void startDiscover()}
					onOpenPicker={() => setPickerOpen(true)}
					onChange={(next) => {
						setSlots(next);
						nextVersion();
					}}
					onTest={(slot) => {
						const model = slot.id.trim();
						if (!model) return;
						setTesting(slot.key);
						void test(model).then((result) => {
							setResults((current) => ({ ...current, [slot.key]: result }));
							setTesting(null);
						});
					}}
				/>
			</FormSection>

			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
			{provider ? <ProviderTryOut provider={provider} /> : null}
			{provider ? <ProviderReferences provider={provider} /> : null}
			<FormFooter>
				<Button type="submit" variant="primary" disabled={fetching} loading={saving}>
					{t("app.save")}
				</Button>
			</FormFooter>
			<ModelPickerDialog
				open={pickerOpen}
				onClose={() => setPickerOpen(false)}
				available={available}
				metadata={metadata}
				slots={slots}
				onApply={(next) => {
					setSlots(next);
					nextVersion();
				}}
			/>
			<DiscardChangesDialog
				open={confirmPreset}
				body={t("models.discard")}
				onCancel={() => setConfirmPreset(false)}
				onConfirm={() => {
					setConfirmPreset(false);
					onChangePreset?.();
				}}
			/>
		</form>
	);
}
