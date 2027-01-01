import type { ProviderProtocol } from "./provider.ts";

/**
 * The wire a device endpoint speaks. A device endpoint is a local model node, and a node serves the
 * same four wires a cloud provider does: the two OpenAI shapes and Gemini's differ in request body
 * and stream, so a node cannot pretend one is another.
 */
export type DeviceModelProtocol = ProviderProtocol;

export interface DeviceProviderTarget {
	kind: "device";
	deviceId: string;
	endpointId: string;
}

export interface DeviceModelEndpoint {
	/** Supports chat streams governed by idle time when the gateway opts in. */
	streamIdle?: true;
	/** Maximum UTF-8 JSON inference body the native shell accepts. Absent on legacy shells. */
	maxRequestBytes?: number;
	endpointId: string;
	revision: number;
	label: string;
	/** The wire the endpoint speaks; a device that names none speaks OpenAI. */
	protocol: DeviceModelProtocol;
}

/**
 * One endpoint as the device-model endpoint list returns it. The device-model wire is OpenAI-only,
 * so this view carries no protocol; the local relay's `DeviceModelEndpoint` names one.
 */
export interface DeviceModelEndpointView {
	deviceId: string;
	endpointId: string;
	revision: number;
	label: string;
}

export type DeviceModelError =
	| "endpoint_unavailable"
	| "model_not_found"
	| "invalid_response"
	| "timeout"
	| "cancelled"
	| "quota_exhausted"
	| "insufficient_quota"
	| "rate_limited"
	| "connection_interrupted"
	| "upstream_rejected";

/** One endpoint a device declares in its own `~/.yonder/local-models.json`, as the sync sends it. */
export interface DeviceSyncModel {
	id: string;
	name?: string;
	contextLength?: number;
	maxOutput?: number;
	efforts?: string[];
	note?: string;
}

export interface DeviceSyncEndpoint {
	/** A UUID: the endpoint's own id, stable for the same slug on the same machine. */
	endpointId: string;
	revision: number;
	name: string;
	protocol: DeviceModelProtocol;
	note?: string;
	/** seed_only (default) writes the note only when the server has none; local_override replaces it. */
	notePolicy?: "seed_only" | "local_override";
	models: DeviceSyncModel[];
}

/**
 * `PUT /v1/providers/device-sync`: a device's own model list, announced so the account can route to
 * it. It never carries a base URL or a key — those stay on the device.
 */
export interface DeviceSyncRequest {
	deviceId: string;
	endpoints: DeviceSyncEndpoint[];
}

export interface DeviceSyncResponse {
	ok: true;
	synced: Array<{ endpointId: string; providerId: string; enabled: boolean }>;
}

export interface DeviceModelInput {
	model: string;
	messages: unknown[];
	max_tokens: number;
	stream: true;
	stream_options: { include_usage: true };
	tools?: unknown[];
	tool_choice?: "none";
}

export interface DeviceAnthropicModelInput {
	model: string;
	system: string;
	/** The reasoning level the model declared, in Anthropic's own field (SPEC §6.4). */
	thinking?: { type: "enabled"; budget_tokens: number } | { type: "adaptive" };
	output_config?: { effort: string };
	messages: {
		role: "user" | "assistant";
		content: (
			| { type: "text"; text: string }
			| { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
			| { type: "tool_result"; tool_use_id: string; content: string; is_error: boolean }
		)[];
	}[];
	max_tokens: number;
	stream: true;
	tools?: { name: string; description: string; input_schema: Record<string, unknown> }[];
	tool_choice?: { type: "none" };
}

/**
 * The device-local relay (the shipped client): one HTTP call made on the device, answered with a
 * head, then ordered body parts, then an end.
 */
export type DeviceLocalRelayInput =
	| { operation: "discover"; protocol: DeviceModelProtocol }
	| { operation: "chat"; protocol: "openai-chat"; body: DeviceModelInput }
	| { operation: "chat"; protocol: "openai-responses"; body: Record<string, unknown> }
	| { operation: "chat"; protocol: "anthropic-messages"; body: DeviceAnthropicModelInput }
	// Gemini's own body shape: `contents` rather than `messages`. The node forwards it unchanged.
	| { operation: "chat"; protocol: "gemini-native"; body: Record<string, unknown> };

export type DeviceLocalRelayRequest = DeviceLocalRelayInput & {
	mode: "device-local";
	endpointId: string;
	revision: number;
	expiresAt: string;
	/** Negotiated chat only. expiresAt gates admission, then progress renews the idle timer without a part-count cap. */
	streamIdle?: true;
};

/**
 * The device-model request/result wire: the server asks the device to discover or infer, and the
 * device POSTs numbered result batches back. A device that advertises this wire answers here.
 */
interface DeviceModelRequestBase {
	type: "device_model.request";
	requestId: string;
	endpointId: string;
	revision: number;
	expiresAt: string;
}

export type DeviceModelRequest =
	| (DeviceModelRequestBase & { operation: "discover" })
	| (DeviceModelRequestBase & { operation: "chat"; body: DeviceModelInput });

export interface DeviceModelStreamBatch {
	seq: number;
	data: string;
	done: boolean;
	error?: DeviceModelError;
}
