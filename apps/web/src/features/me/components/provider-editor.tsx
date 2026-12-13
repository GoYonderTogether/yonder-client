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
	FormFooter,
	Listbox,
	type ListboxProps,
	PasswordField,
	TextArea,
	TextInput,
	type TextInputProps,
} from "@yonder/ui-components";
import { DiscardChangesDialog } from "@yonder/ui-shell";
import { ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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

const settingRow = "flex min-h-[var(--control-md)] min-w-0 items-center gap-[var(--spacing-2)]";
const settingLabel = "w-[5.5rem] shrink-0 text-caption text-[var(--color-text-secondary)]";
const settingInput =
	"min-w-0 flex-1 rounded-none! bg-transparent! px-0! focus-within:outline-none! focus-within:shadow-[inset_0_-1px_var(--color-accent)]";

function Setting({
	id,
	label,
	required,
	children,
}: {
	id: string;
	label: string;
	required?: boolean | undefined;
	children: ReactNode;
}) {
	return (
		<div className={settingRow}>
			<label htmlFor={id} className={settingLabel}>
				{label}
				{required ? (
					<span aria-hidden="true" className="ms-[var(--spacing-1)] text-[var(--color-danger)]">
						*
					</span>
				) : null}
			</label>
			{children}
		</div>
	);
}

function TextSetting({ label, ...props }: TextInputProps & { label: string }) {
	const id = useId();
	return (
		<Setting label={label} id={id} required={props.required}>
			<TextInput id={id} className={settingInput} {...props} />
		</Setting>
	);
}

function ChoiceSetting({ requiredMark, ...props }: ListboxProps & { requiredMark?: boolean }) {
	const id = useId();
	return (
		<Setting id={id} label={props.label} required={requiredMark}>
			<Listbox
				{...props}
				id={id}
				className="h-[var(--control-md)] flex-1"
				triggerClassName="w-full disabled:cursor-default! disabled:[&>svg]:hidden"
			/>
		</Setting>
	);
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
	const supportsDesktop = (candidate: DeviceSummary) => ["macos", "windows", "linux"].includes(candidate.platform);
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
	const [protocol, setProtocol] = useState<ProviderProtocol>(
		presetProtocol(provider?.protocol) ?? presetProtocol(preset?.protocol) ?? "openai-chat",
	);
	const [name, setName] = useState(provider?.name ?? preset?.name ?? "");
	const noteId = useId();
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
	const canRegister = !!(registerEndpoint && device?.current && supportsDesktop(device));
	const fixedDeviceProtocol = currentTarget ? presetProtocol(provider?.protocol) : undefined;
	const known = device?.modelEndpoints ?? [];
	// New providers on this desktop take a new local address, never a saved endpoint choice.
	const selectedEndpointId = canRegister && !currentTarget ? "" : endpointId;
	const selectedProtocol = presetProtocol(known.find((item) => item.endpointId === selectedEndpointId)?.protocol);
	// An approved address speaks its registered wire; only a new address takes the form's choice.
	const deviceProtocol: ProviderProtocol = fixedDeviceProtocol ?? selectedProtocol ?? protocol;
	// The one address field serves both origins: on a device it is the device's own address.
	const deviceAddress = localUrl;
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
	const needsKey = !onDevice && (replacing || destinationChanged);
	const [cloudFirst, setCloudFirst] = useState(provider?.transports?.[0] !== "device" || !alsoCloud);
	const dual = onDevice && alsoCloud;
	const needsCloudKey = dual && (replacing || destinationChanged);
	const discoverOnDevice = onDevice && !(dual && cloudFirst);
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
		JSON.stringify({ name, note, baseUrl, protocol, deviceId, endpointId, localUrl, slots, alsoCloud, cloudFirst }),
	);
	const dirty =
		Boolean(apiKey || localKey) ||
		JSON.stringify({ name, note, baseUrl, protocol, deviceId, endpointId, localUrl, slots, alsoCloud, cloudFirst }) !==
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
		setAvailable: (models) => {
			setAvailable([...new Set(models)]);
			setPickerOpen(models.length > 0);
		},
		setMetadata,
		version,
		nextVersion,
	});

	function resetDiscovery() {
		setResults({});
		nextVersion();
		setAvailable([]);
		setMetadata({});
		setError(null);
		binding.reset();
	}
	// Never carry a device key or address into a cloud request, including after a location change.
	function chooseLocation(value: string) {
		if ((!onDevice || dual) && isLoopbackProviderAddress(baseUrl)) {
			setLocalUrl(baseUrl);
			setBaseUrl("");
		}
		setLocalKey("");
		setApiKey("");
		setAlsoCloud(false);
		setDeviceId(value);
		setEndpointId("");
		resetDiscovery();
	}

	async function startDiscover() {
		if (discoverOnDevice ? !targetReady || device?.status !== "online" : !isHttpsAddress(baseUrl)) {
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
		if ((!onDevice || dual) && isLoopbackProviderAddress(baseUrl)) {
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
		if ((!onDevice || dual) && !isHttpsAddress(baseUrl)) {
			setError(t("models.invalidUrl"));
			return;
		}
		if ((needsKey || needsCloudKey) && !apiKey.trim()) {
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
			<Setting label={label} id={id} required={required}>
				<PasswordField
					id={id}
					className={settingInput}
					aria-label={label}
					value={local ? localKey : apiKey}
					disabled={saving}
					onChange={(event) => {
						if (local) setLocalKey(event.target.value);
						else setApiKey(event.target.value);
						resetDiscovery();
					}}
					showLabel={t("models.showKey")}
					hideLabel={t("models.hideKey")}
					autoComplete="off"
					autoCapitalize="off"
					required={required}
				/>
				{!onDevice && preset?.keyUrl ? (
					<a
						className="inline-flex items-center gap-[var(--spacing-1)] text-caption text-[var(--color-accent-text)]"
						href={preset.keyUrl}
						target="_blank"
						rel="noreferrer"
					>
						{t("models.getKey")} <ExternalLink size={12} aria-hidden="true" />
					</a>
				) : null}
			</Setting>
		);
	}

	return (
		<form
			noValidate
			onSubmit={(event) => void startSave(event)}
			className="flex min-w-0 flex-col gap-[var(--spacing-2)]"
		>
			<div className="min-w-0 divide-y divide-[var(--color-border-subtle)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] px-[var(--spacing-3)] sm:[--control-md:calc(var(--control-sm)_+_var(--spacing-1))]">
				<TextSetting
					label={t("models.name")}
					trailing={
						preset && onChangePreset ? (
							<button
								type="button"
								className="text-caption text-[var(--color-accent-text)]"
								disabled={saving}
								onClick={() => {
									if (dirty) setConfirmPreset(true);
									else onChangePreset();
								}}
							>
								{t("models.chooseAgain")}
							</button>
						) : null
					}
					value={name}
					onChange={(event) => setName(event.target.value)}
					required
					disabled={saving}
				/>
				<Setting id={noteId} label={t("models.note")}>
					<TextArea
						id={noteId}
						rows={1}
						className={`${settingInput} h-[var(--control-md)] min-h-0! resize-none! overflow-hidden py-0! leading-[var(--control-md)] focus:h-[calc(3*var(--control-md))] focus:overflow-auto focus:leading-[var(--text-body--line-height)]`}
						value={note}
						onChange={(event) => setNote(event.target.value)}
						placeholder={t("models.noteHint")}
						maxLength={500}
						disabled={saving}
					/>
				</Setting>

				<ChoiceSetting
					label={t("models.location")}
					value={deviceId}
					options={locationOptions}
					onChange={chooseLocation}
					disabled={saving || !!provider}
					requiredMark={!onDevice && isLoopbackProviderAddress(baseUrl)}
				/>
				{onDevice ? (
					<Checkbox
						className="flex! min-h-[var(--control-md)] items-center!"
						checked={alsoCloud}
						disabled={saving}
						onChange={(e) => {
							setAlsoCloud(e.target.checked);
							setApiKey("");
							resetDiscovery();
						}}
					>
						{t("models.alsoCloud")}
					</Checkbox>
				) : null}
				{onDevice && !addEndpoint ? (
					<ChoiceSetting
						label={t("models.baseUrl")}
						requiredMark
						disabled={saving || !!currentTarget}
						value={selectedEndpointId}
						onChange={(value) => {
							setEndpointId(value);
							setLocalKey("");
							setApiKey("");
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
					<TextSetting
						label={t("models.baseUrl")}
						type="url"
						value={onDevice ? localUrl : baseUrl}
						onChange={(event) => {
							if (onDevice) {
								setLocalKey("");
								setLocalUrl(event.target.value);
							} else {
								setApiKey("");
								setBaseUrl(event.target.value);
							}
							resetDiscovery();
						}}
						placeholder={PROTOCOL_EXAMPLES[onDevice ? deviceProtocol : protocol].placeholder}
						title={onDevice ? undefined : t("models.baseUrlHint", { path: PROTOCOL_EXAMPLES[protocol].path })}
						required
						disabled={saving}
					/>
				)}
				{dual ? (
					<>
						<ChoiceSetting
							label={t("models.transports")}
							disabled={saving}
							value={cloudFirst ? "cloud" : "device"}
							options={[
								{ value: "cloud", label: t("models.cloudFirst") },
								{ value: "device", label: t("models.deviceFirst") },
							]}
							onChange={(v) => {
								setCloudFirst(v === "cloud");
								resetDiscovery();
							}}
						/>
						<TextSetting
							label={t("models.cloudUrl")}
							value={baseUrl}
							required
							type="url"
							disabled={saving}
							onChange={(e) => {
								setBaseUrl(e.target.value);
								setApiKey("");
								resetDiscovery();
							}}
						/>
						{keySetting("dual-cloud")}
					</>
				) : null}

				<ChoiceSetting
					label={t("models.protocol")}
					value={onDevice ? deviceProtocol : protocol}
					disabled={saving || (onDevice && (Boolean(endpoint) || Boolean(fixedDeviceProtocol)))}
					onChange={(value) => {
						setLocalKey("");
						setApiKey("");
						setProtocol(value as ProviderProtocol);
						resetDiscovery();
					}}
					options={PROTOCOL_OPTIONS.map((value) => ({ value, label: t(`models.protocolName.${value}`) }))}
				/>

				{!onDevice ? keySetting("cloud") : canSetLocalKey ? keySetting("device") : null}
			</div>

			<div className="min-w-0 rounded-[var(--radius-card)] bg-[var(--color-bg-card)] px-[var(--spacing-3)]">
				<ProviderModelSlots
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
					onChange={(next) => {
						setSlots(next);
						setResults({});
						nextVersion();
					}}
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
			</div>

			{error ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{error}
				</p>
			) : null}
			<div className="sticky bottom-0 z-10 bg-[var(--color-bg-base)] pb-[var(--spacing-2)]">
				<FormFooter>
					<Button type="submit" variant="primary" disabled={fetching} loading={saving}>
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
					onApply={(next) => {
						setSlots(next);
						setResults({});
						nextVersion();
					}}
				/>
			)}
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
