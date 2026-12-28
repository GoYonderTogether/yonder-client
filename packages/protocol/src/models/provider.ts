import type { DeviceProviderTarget } from "./device-provider.ts";

/**
 * The four upstream wire formats. They are not interchangeable: each has its own request body and
 * stream shape, and each has an adapter file of the same name under `agent/models/src/adapters`.
 * `openai` and `anthropic` are the names older clients send; the server maps them on save.
 */
export type ProviderTransport = "cloud" | "device";

export type ProviderProtocol = "openai-chat" | "openai-responses" | "anthropic-messages" | "gemini-native";

export type ModelEffort = "off" | "low" | "medium" | "high" | "max";

/** Account defaults. A null background order inherits the normal model order. */
export interface ModelPolicy {
	fallback: "official" | "own" | "pause";
	allowExtra: boolean;
	/** Allow a device-only model to fall back to cloud execution. */
	allowCloud: boolean;
	backgroundOrder: string[] | null;
}

/** PUT must send the revision returned by GET. A stale revision returns HTTP 409. */
export interface ModelPolicySnapshot extends ModelPolicy {
	revision: number;
}

export interface Provider {
	id: string;
	scope: "platform" | "user";
	name: string;
	note?: string | null;
	website?: string | null;
	baseUrl: string;
	/**
	 * The upstream wire this provider speaks. The server always answers with one of the four names;
	 * the two older names are accepted here so a client built before the four-protocol release still
	 * type-checks against the same shared package.
	 */
	protocol: ProviderProtocol | "openai" | "anthropic";
	/**
	 * The models this provider may be asked for: the owner's own list minus anything turned off.
	 * A disabled model is not here, so no picker, tool or run can choose it.
	 */
	models: string[];
	/**
	 * The models this provider knows but the owner turned off, with what they declare, so the
	 * settings page can offer them back. Absent when nothing is off.
	 */
	disabledModels?: string[];
	/** A stable, selectable choice for each model id exposed by the provider. */
	modelChoices?: Record<string, string>;
	/** The model this provider answers with; null when it has none. */
	defaultModel?: string | null;
	/** Per-model display names, windows and declared effort levels, keyed by model id. */
	metadata?: Record<string, ProviderModelMetadata>;
	keyConfigured: boolean;
	enabled: boolean;
	isDefault: boolean;
	/** cloud = the server calls out directly; device = the call is relayed through a device session. */
	origin: "cloud" | "device";
	/**
	 * The channels a call to this provider may use, in the order they are tried: `cloud` from the
	 * server, `device` through the owner's own machine. A provider may offer both — useful when the
	 * server cannot reach an address the owner's machine can, or the other way round. At least one
	 * is always present.
	 */
	transports?: ProviderTransport[];
	/** Set only when origin is device. */
	deviceId?: string | null;
	deviceName?: string | null;
	/** Local-key mode: a device-owned profile, never a server URL or key. */
	endpointId?: string;
	deviceStatus?: "online" | "offline";
	/** Read compatibility with the device model-release clients: the selected device endpoint. */
	target?: DeviceProviderTarget;
}

/** Public platform catalog: upstream connection details never leave the server. */
export interface PlatformModel {
	id: string;
	name: string;
	enabled: boolean;
	isDefault: boolean;
	multiplier?: number;
	efforts?: ModelEffort[];
}

export interface ProviderList {
	items: Provider[];
	platformModels: PlatformModel[];
	defaultChoice?: string | null;
	/** The account's ordered model choices. Missing on servers that predate ordered choices. */
	modelOrder?: string[] | null;
	/** Ordered subtask allowlist, default first. Null uses the platform baseline. */
	subtaskModelOrder?: string[] | null;
	/** Official fallback model ID, independent of the account's selected primary. */
	baselineChoice?: string | null;
}

/** Keys only travel from the user's form to the server; they are absent from Provider. */
export interface SaveProviderRequest {
	name: string;
	note?: string | null;
	website?: string | null;
	baseUrl?: string;
	target?: DeviceProviderTarget;
	/** The four wire names, plus the two pre-release names a device-model client may still send. */
	protocol: Provider["protocol"] | "openai" | "anthropic";
	models: string[];
	/**
	 * Models this provider knows that the owner keeps off. They are not in `models`, so nothing can
	 * choose them, and the switch survives a later discovery pass or device sync. Their metadata
	 * travels in `metadata` as usual, so turning one back on shows the window and levels it had.
	 */
	disabledModels?: string[];
	/** Which of `models` this provider answers with; omitting it preserves an existing enabled default, otherwise picks the first. */
	defaultModel?: string | null;
	apiKey?: string;
	metadata?: Record<string, ProviderModelMetadata>;
	/** Default is cloud. Device requires deviceId and lets baseUrl be a local address. */
	origin?: "cloud" | "device";
	/**
	 * The channels this provider may be called through. Omitted keeps what is stored (or derives
	 * it from `origin` for a new provider); a save is refused when one named channel has nothing
	 * behind it — a cloud channel needs an address and a key, a device channel a registered endpoint.
	 */
	transports?: ProviderTransport[];
	/** The device that relays the calls; required when origin is device. */
	deviceId?: string;
	endpointId?: string;
}

/** Device-gateway candidates: the devices a provider may bind to. */
export interface RelayDevice {
	id: string;
	name: string;
	platform: string;
	online: boolean;
}

export interface ProviderModelMetadata {
	/** What the app shows a person; the endpoint is always sent the model id instead. */
	name?: string;
	contextLength?: number;
	/** The most one answer may generate, in tokens, as the provider or the person declared it. */
	maxOutput?: number;
	capabilities?: Record<string, boolean>;
	/**
	 * The reasoning levels this model's upstream really accepts, weakest first
	 * (`off`, `low`, `medium`, `high`, `max`). Empty or absent means the model is never sent a
	 * thinking field: some upstreams answer a 400 for one they do not know.
	 */
	efforts?: string[];
	/**
	 * The person's or a model's own short note on this model, at most 500 characters: what it is good
	 * at, which projects it suits, what to watch for. Read by people and by models choosing a model.
	 */
	note?: string | null;
}

/** How one note write treats the stored text: replace it, append to it, or clear it. */
export type NoteUpdateMode = "replace" | "append" | "clear";

export interface UpdateNoteRequest {
	mode: NoteUpdateMode;
	/** replace: the new text (null or "" clears); append: the text to add; clear: ignored. */
	note?: string | null;
	/** What append puts between the stored text and the new one; defaults to "\n". */
	separator?: string;
}

export interface UpdateNoteResponse {
	ok: true;
	note: string | null;
	updatedAt: string;
}

export interface BatchNoteUpdateItem {
	targetKind: "provider" | "model";
	/** prv_… for a provider, mdl_… for a model. */
	id: string;
	mode: NoteUpdateMode;
	note?: string | null;
	separator?: string;
}

export interface BatchUpdateNotesRequest {
	/** 1..50 items, applied atomically in one transaction across providers and models. */
	items: BatchNoteUpdateItem[];
}

export interface BatchUpdateNotesResponse {
	ok: true;
	updated: Array<{
		targetKind: "provider" | "model";
		id: string;
		note: string | null;
		updatedAt: string;
	}>;
}

export interface DiscoverModelsRequest {
	baseUrl?: string;
	origin?: "device";
	deviceId?: string;
	endpointId?: string;
	target?: DeviceProviderTarget;
	protocol: Provider["protocol"];
	providerId?: string;
	apiKey?: string;
}

/**
 * `PUT /v1/providers/:id/models/:model/enabled`: the owner's switch for one model. A model turned
 * off leaves `Provider.models`, every picker, the Bot's `models` tool and any run that would choose
 * it; turning it back on makes it selectable again. A device sync or a discovery pass never
 * overrides this.
 */
export interface SetModelEnabledRequest {
	enabled: boolean;
}

export interface SetModelEnabledResponse {
	ok: true;
	providerId: string;
	model: string;
	enabled: boolean;
	/** The provider as it now stands, so the page can redraw without a second read. */
	provider: Provider;
}

// --- Scene models (reviews/20261129-scene-models DESIGN §二; docs/design/27-场景模型.md) ---------------

/**
 * The five scenes an owner picks a model for (DESIGN 2026-11-29 第二节). They are the user-facing
 * groupings, not run purposes. Only `memory` and `proactive` may be paid from the owner's quota.
 */
export type Scene = "chat" | "task" | "schedule" | "memory" | "proactive";

/** Who pays for a scene that runs on a platform model; only legal (`quota`) for memory/proactive. */
export type ScenePayer = "platform" | "quota";

/** What one scene actually resolves to right now: the provider and model a call would use. */
export interface SceneEffective {
	/** The provider that would serve the call. */
	providerId: string;
	model: string;
	/** Who would be charged: the platform, or the owner's quota (only for a quota-paid memory/proactive scene). */
	payer: ScenePayer;
}

/** One scene's setting and what it resolves to right now. */
export interface SceneModel {
	scene: Scene;
	/** The model choice id (own provider or platform model), or null to follow the fallback model. */
	choice: string | null;
	/** The scene's own ordered choices, starting with its primary model. */
	modelOrder?: string[] | null;
	/** The stored payer. */
	payer: ScenePayer;
	/** The provider and model the scene resolves to at this moment, and who pays. */
	effective: SceneEffective;
}

/** `GET /v1/models/scenes`: every scene, in settings order. */
export interface SceneList {
	scenes: SceneModel[];
}

/** What still points at one of the account's own providers, for the delete-impact list and 409 details. */
export interface ProviderReferences {
	global?: boolean;
	scenes: Scene[];
	bots: { id: string; name: string }[];
	taskSessions: { id: string; title: string | null }[];
}

/** `GET /v1/models/providers/:id/references` */
export interface ProviderReferencesResponse {
	references: ProviderReferences;
}

/**
 * One task session's own model choice and what it resolves to right now (`GET`/`PUT
 * /v1/models/task-sessions/:id`). A task session is the `task` scene; its choice is the first layer
 * of the five-layer chain, above the Bot, the scene and the fallback model.
 */
export interface TaskSessionModel {
	/** The conversation's own choice id, or null (follow the Bot, scene and fallback model). */
	choice: string | null;
	effort?: ModelEffort | null;
	assignedChoice?: string | null;
	assignedEffort?: ModelEffort | null;
	allowedModelChoices?: string[] | null;
	effectiveChoice?: string | null;
	effectiveEffort?: ModelEffort | null;
	effective: SceneEffective;
}

/** `PUT /v1/models/scenes/:scene`: absent fields keep their current value; `choice: null` follows the fallback. */
export interface SaveSceneRequest {
	choice?: string | null;
	payer?: ScenePayer;
	modelOrder?: string[] | null;
}

/**
 * `POST /v1/models/providers/:id/test`: one real sentence sent through a provider's adapter. On
 * success `ok` is true with the model and the time to the first token. On an upstream rejection the
 * call returns `ok: false` with the upstream status and the first 1 KB of its (secret-scrubbed) body;
 * a device provider that is offline reports through the normal error shape instead.
 */
export interface ProviderTestResult {
	ok: boolean;
	model: string;
	/** Milliseconds from the request to the first streamed token; null when nothing arrived. */
	firstTokenMs: number | null;
	error?: { status: number | null; body: string };
}

/** Own provider activity. Amounts are decimal strings, grouped by currency and source. */
export interface ProviderInsights {
	activeFallback?: { model: string; reason: string; toProvider: string | null; toModel: string | null; until: string };
	providerId: string;
	days: number;
	calls: number;
	systemCalls: number;
	unknownCostCalls: number;
	costs: { currency: string; amount: string; source: "reported" | "computed" }[];
	references: { kind: "account" | "bot" | "task" | "scene" | "bot_scope"; name: string; model: string | null }[];
	/** One-based candidate positions before Bot and task overrides. */
	expected: { scene: Scene; model: string; position: number; transport: ProviderTransport }[];
	recent: {
		transport?: ProviderTransport | null;
		at: string;
		model: string;
		ok: boolean;
		reason: string | null;
		fallbackIndex: number;
		scene: string | null;
		runId: string | null;
	}[];
}
