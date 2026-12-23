import type {
	DeviceModelEndpoint,
	DeviceModelProtocol,
	DeviceSummary,
	Provider,
	ProviderModelMetadata,
	ProviderProtocol,
} from "@yonder/protocol";
import { useProviderActions } from "@yonder/ui-data";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "./devices-section.tsx";

// --- String & URL normalization ---

/** An address without its trailing slashes, for comparing two spellings of one place. */
export function normalise(value: string): string {
	return value.trim().replace(/\/+$/, "");
}

export const normaliseUrl = normalise;

/** Display names from the metadata map, so a slot can show one without the rest of the row. */
export function namesFrom(
	metadata: Record<string, ProviderModelMetadata> | undefined,
): Record<string, string> | undefined {
	if (!metadata) return undefined;
	const names = Object.fromEntries(
		Object.entries(metadata)
			.filter(([, item]) => item.name)
			.map(([id, item]) => [id, item.name as string]),
	);
	return Object.keys(names).length ? names : undefined;
}

const SUFFIXES: Record<ProviderProtocol, readonly RegExp[]> = {
	"openai-chat": [/\/chat\/completions$/i, /\/models$/i],
	"openai-responses": [/\/responses$/i, /\/models$/i],
	"anthropic-messages": [/\/messages$/i, /\/models$/i, /\/v1$/i],
	"gemini-native": [/\/models(\/[^/]*)?$/i, /\/v1(beta\d*)?$/i],
};

/** Strip wire-specific suffixes that the adapter appends itself. */
export function normalizeAddress(value: string, protocol: ProviderProtocol): string {
	let address = normalise(value);
	for (const suffix of SUFFIXES[protocol] ?? []) address = normalise(address.replace(suffix, ""));
	return address;
}

// --- Token counts ---

export function parseTokens(input: string): number | null {
	const match = /^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*([km]?)\s*(?:tokens?)?\s*$/i.exec(input);
	if (!match) return null;
	const base = Number((match[1] as string).replace(/,/g, ""));
	const unit = (match[2] ?? "").toLowerCase();
	const value = Math.round(base * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1));
	return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The shortest exact spelling: `1M`, `200K`, or the plain number when no unit divides it evenly. */
export function formatTokens(value: number): string {
	if (value >= 1_000_000 && value % 100_000 === 0) return `${value / 1_000_000}M`;
	if (value >= 1_000 && value % 1_000 === 0) return `${value / 1_000}K`;
	return String(value);
}

// --- Local & remote provider locations ---

export type RegisterLocalProviderEndpoint = (
	input: // A device endpoint advertises one of the two device wires, not the four upstream names.
		| {
				deviceId: string;
				baseUrl: string;
				protocol?: DeviceModelProtocol;
				label?: string;
				apiKey?: string;
				headers?: Record<string, string>;
		  }
		| {
				deviceId: string;
				endpointId: string;
				protocol?: DeviceModelProtocol;
				apiKey?: string;
				headers?: Record<string, string>;
		  },
) => Promise<Omit<DeviceModelEndpoint, "protocol"> & { protocol?: DeviceModelProtocol }>;

export interface NativeProviderBinding {
	deviceId: string;
	endpointId: string;
}

export interface ProviderPreset {
	id: string;
	name: string;
	baseUrl: string;
	models: string;
	keyUrl: string | null;
	/** The four wire names, or a preset predating them naming `openai`/`anthropic`. */
	protocol?: Provider["protocol"] | "openai" | "anthropic";
	target?: NativeProviderBinding | undefined;
	note?: string | null;
	website?: string | null;
}

export type ProviderAddFailure = (phase: "save" | "discover", error: unknown, startedAt: number) => void;

export function localProviderBinding(provider?: Provider): NativeProviderBinding | undefined {
	return provider?.origin === "device" && provider.deviceId && provider.endpointId
		? { deviceId: provider.deviceId, endpointId: provider.endpointId }
		: undefined;
}

export function isLegacyDeviceProvider(provider: Provider) {
	return provider.origin === "device" && !localProviderBinding(provider);
}

export interface RegisteredLocalProviderEndpoint {
	baseUrl: string;
	protocol: DeviceModelProtocol;
	target: NativeProviderBinding;
	revision: number;
}

export const CLOUD_PROVIDER = "cloud";
export const NEW_ENDPOINT = "new-local-endpoint";

export function isLoopbackProviderAddress(address: string) {
	try {
		const url = new URL(address.trim());
		return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
	} catch {
		return false;
	}
}

export function isLocalProviderAddress(address: string) {
	try {
		const url = new URL(address.trim());
		return (
			url.protocol === "http:" &&
			isLoopbackProviderAddress(address) &&
			["/", "/v1", "/v1/"].includes(url.pathname) &&
			!url.username &&
			!url.password &&
			!url.search &&
			!url.hash
		);
	} catch {
		return false;
	}
}

/**
 * An address the person's own device may call on its behalf: this machine's loopback, or a public
 * https provider the device itself reaches.
 */
export function isDeviceProviderAddress(address: string): boolean {
	return isLocalProviderAddress(address) || isHttpsAddress(address);
}

export function providerDeviceLabel(device: DeviceSummary, t: ReturnType<typeof useTranslation>["t"], locale: string) {
	const when = device.lastOnlineAt ? new Date(device.lastOnlineAt) : null;
	const at =
		when && !Number.isNaN(when.getTime())
			? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(when)
			: "";
	const status =
		device.status === "online"
			? t("models.deviceOnline")
			: at
				? t("models.deviceLastSeen", { at })
				: t("models.deviceOffline");
	return `${deviceDisplayName(device)} · ${status}`;
}

export function isHttpsAddress(value: string): boolean {
	try {
		const url = new URL(value.trim());
		return (
			url.protocol === "https:" &&
			!isLoopbackProviderAddress(value) &&
			Boolean(url.hostname) &&
			!url.username &&
			!url.password &&
			!url.search &&
			!url.hash
		);
	} catch {
		return false;
	}
}

// --- Device endpoint binding ---

/** A device endpoint the form should produce, or the reason it cannot. */
export type ResolvedTarget = { target: NativeProviderBinding } | { error: "deviceUnavailable" };

export function useDeviceBinding(options: {
	deviceId: string;
	device: DeviceSummary | undefined;
	endpointId: string;
	localUrl: string;
	localKey: string;
	localHeaders?: Record<string, string> | undefined;
	deviceProtocol: ProviderProtocol;
	canRegister: boolean;
	canSetLocalKey: boolean;
	registerEndpoint: RegisterLocalProviderEndpoint | undefined;
	version: number;
}) {
	const { t } = useTranslation();
	const actions = useProviderActions();
	const registered = useRef<RegisteredLocalProviderEndpoint | null>(null);
	const reset = () => {
		registered.current = null;
	};
	const endpoint = options.device?.modelEndpoints?.find((item) => item.endpointId === options.endpointId);
	const addEndpoint = Boolean(options.canRegister && !options.endpointId);
	const versionRef = useRef(options.version);
	versionRef.current = options.version;

	async function resolveTarget(version: number): Promise<NativeProviderBinding> {
		const { deviceId, endpointId, canRegister, registerEndpoint } = options;
		const deviceProtocol: DeviceModelProtocol = options.deviceProtocol;
		const key = options.canSetLocalKey ? options.localKey.trim() : "";
		const headers =
			options.localHeaders && Object.keys(options.localHeaders).length > 0 ? options.localHeaders : undefined;
		const current = options.device?.modelEndpoints?.find((item) => item.endpointId === endpointId);
		if (current && !key && !headers) return { deviceId, endpointId: current.endpointId };
		if (!registerEndpoint || !canRegister || (!current && (!addEndpoint || !isDeviceProviderAddress(options.localUrl))))
			throw new Error("Unapproved local endpoint");
		const address = normaliseUrl(options.localUrl);
		const previous = registered.current;
		let target =
			!current && previous?.baseUrl === address && previous.target.deviceId === deviceId ? previous.target : undefined;
		let revision = target ? previous?.revision : undefined;
		if (!target || key || headers) {
			const local = { deviceId, baseUrl: address, protocol: deviceProtocol, label: t("models.localEndpoint") } as const;
			const result = await registerEndpoint(
				current
					? {
							deviceId,
							endpointId: current.endpointId,
							...(key ? { apiKey: key } : {}),
							...(headers ? { headers } : {}),
						}
					: { ...local, ...(key ? { apiKey: key } : {}), ...(headers ? { headers } : {}) },
			);
			if (
				(current && result.endpointId !== current.endpointId) ||
				(result.protocol ?? "openai-chat") !== deviceProtocol
			)
				throw new Error("Unexpected endpoint");
			target = { deviceId, endpointId: result.endpointId };
			revision = result.revision;
			if (!current) registered.current = { baseUrl: address, protocol: deviceProtocol, target, revision };
		}
		for (const delay of [0, 150, 350, 750]) {
			if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay));
			if (versionRef.current !== version) throw new Error("Selection changed");
			const { items } = await actions.readDevices();
			const ready = items
				.find((item) => item.id === deviceId)
				?.modelEndpoints?.some(
					(item) =>
						item.endpointId === target?.endpointId && item.revision === revision && item.protocol === deviceProtocol,
				);
			if (ready) return target;
		}
		throw new Error("Device endpoint not ready");
	}

	return { endpoint, addEndpoint, resolveTarget, reset };
}

/** What a discovery pass reports back: the ids, and whatever metadata the endpoint volunteered. */
export interface DiscoveryResult {
	models: string[];
	metadata: Record<string, ProviderModelMetadata>;
}

// --- Model family defaults ---

export type EffortLevel = "off" | "low" | "medium" | "high" | "max";

export interface ModelFamily {
	match: RegExp;
	window: number;
	efforts: EffortLevel[];
	label?: string;
}

export const MODEL_FAMILIES: readonly ModelFamily[] = [
	{
		match: /claude-(opus|sonnet|haiku)-5|claude-fable-5/,
		window: 1_000_000,
		efforts: ["low", "medium", "high", "max"],
		label: "Claude 5",
	},
	{
		match: /claude-(opus|sonnet|haiku)-4/,
		window: 200_000,
		efforts: ["low", "medium", "high", "max"],
		label: "Claude 4",
	},
	{ match: /gpt-6|gpt-5\.6/, window: 1_050_000, efforts: ["low", "medium", "high"], label: "GPT" },
	{ match: /gpt-5(?!\.6)|o[34](-|$)/, window: 400_000, efforts: ["low", "medium", "high"], label: "GPT" },
	{ match: /deepseek/, window: 1_000_000, efforts: ["off", "low", "medium", "high"], label: "DeepSeek" },
	{ match: /glm-5|glm-4\.6|glm-4\.5/, window: 200_000, efforts: ["off", "low", "medium", "high"], label: "GLM" },
	{ match: /kimi-k3|kimi-k2|kimi-k1\.5/, window: 256_000, efforts: ["off", "low", "medium", "high"], label: "Kimi" },
	{ match: /qwen3|qwen-max|qwen-plus/, window: 256_000, efforts: ["off", "low", "medium", "high"], label: "Qwen" },
	{
		match: /gemini-3|gemini-2\.5/,
		window: 1_000_000,
		efforts: ["off", "low", "medium", "high", "max"],
		label: "Gemini",
	},
	{ match: /minimax-m|abab/, window: 204_800, efforts: ["off", "low", "medium", "high"], label: "MiniMax" },
	{ match: /grok-[34]/, window: 256_000, efforts: ["off", "low", "medium", "high"], label: "Grok" },
	{ match: /llama-?[34]/, window: 128_000, efforts: [], label: "Llama" },
	{ match: /mistral-large|magistral/, window: 128_000, efforts: [], label: "Mistral" },
	{ match: /step-[35]/, window: 128_000, efforts: ["off", "low", "medium", "high"], label: "Step" },
	{ match: /hunyuan/, window: 128_000, efforts: ["off", "low", "medium", "high"], label: "Hunyuan" },
];

export function familyOf(id: string): ModelFamily | undefined {
	const lower = id.toLowerCase();
	return MODEL_FAMILIES.find((family) => family.match.test(lower));
}

export interface ModelDefaults {
	name?: string;
	contextLength?: number;
	efforts?: EffortLevel[];
}

const EFFORT_LEVELS: readonly EffortLevel[] = ["off", "low", "medium", "high", "max"];

export function defaultsFor(id: string, declared: ProviderModelMetadata | undefined): ModelDefaults {
	const family = familyOf(id);
	const declaredEfforts = Array.isArray(declared?.efforts)
		? declared.efforts.filter((level): level is EffortLevel => EFFORT_LEVELS.includes(level as EffortLevel))
		: [];
	return {
		...(declared?.name ? { name: declared.name } : {}),
		...(declared?.contextLength
			? { contextLength: declared.contextLength }
			: family
				? { contextLength: family.window }
				: {}),
		...(declaredEfforts.length
			? { efforts: declaredEfforts }
			: family?.efforts.length
				? { efforts: [...family.efforts] }
				: {}),
	};
}
