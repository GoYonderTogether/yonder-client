import type {
	BatchUpdateNotesRequest,
	BatchUpdateNotesResponse,
	DeviceModelEndpointView,
	DeviceSyncRequest,
	DeviceSyncResponse,
	DiscoverModelsRequest,
	Provider,
	ProviderBalance,
	ProviderInsights,
	ProviderList,
	ProviderModelMetadata,
	ProviderReferencesResponse,
	ProviderTestResult,
	SaveProviderRequest,
	SaveSceneRequest,
	Scene,
	SceneList,
	SceneModel,
	SetModelEnabledResponse,
	TaskSessionModel,
	UpdateNoteRequest,
	UpdateNoteResponse,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

/** The account's own model providers. */
export function providerEndpoints(client: ApiClient) {
	return {
		providerUsage(signal?: AbortSignal): Promise<{
			items: Pick<ProviderInsights, "providerId" | "days" | "calls" | "systemCalls" | "costs" | "unknownCostCalls">[];
		}> {
			return client.request("/v1/providers/usage", signal ? { signal } : undefined);
		},
		providerInsights(id: string, signal?: AbortSignal): Promise<ProviderInsights> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/insights`, signal ? { signal } : undefined);
		},
		providerBalance(id: string, signal?: AbortSignal): Promise<ProviderBalance> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/balance`, signal ? { signal } : undefined);
		},
		providers(): Promise<ProviderList> {
			return client.request("/v1/providers");
		},

		/** One own provider's note: replace, append to, or clear it. */
		updateProviderNote(id: string, body: UpdateNoteRequest): Promise<UpdateNoteResponse> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/note`, { method: "PATCH", body });
		},

		/** One own model's note (mdl_…); a platform model is refused with 404. */
		updateModelNote(id: string, body: UpdateNoteRequest): Promise<UpdateNoteResponse> {
			return client.request(`/v1/models/${encodeURIComponent(id)}/note`, { method: "PATCH", body });
		},

		/** 1..50 provider and model notes in one atomic write. */
		batchUpdateNotes(body: BatchUpdateNotesRequest): Promise<BatchUpdateNotesResponse> {
			return client.request("/v1/models/notes", { method: "PATCH", body });
		},

		/** The owner's switch for one model: off removes it from every picker, tool and run. */
		setModelEnabled(providerId: string, model: string, enabled: boolean): Promise<SetModelEnabledResponse> {
			return client.request(
				`/v1/providers/${encodeURIComponent(providerId)}/models/${encodeURIComponent(model)}/enabled`,
				{ method: "PUT", body: { enabled } },
			);
		},

		providerDeviceEndpoints(signal?: AbortSignal): Promise<{ items: DeviceModelEndpointView[] }> {
			return client.request("/v1/providers/device-endpoints", signal ? { signal } : undefined);
		},

		/** A device announces its own model list; the server upserts providers and keeps stored notes. */
		syncDeviceProviders(body: DeviceSyncRequest): Promise<DeviceSyncResponse> {
			return client.request("/v1/providers/device-sync", { method: "PUT", body });
		},

		discoverModels(
			body: DiscoverModelsRequest,
		): Promise<{ models: string[]; metadata?: Record<string, ProviderModelMetadata> }> {
			return client.request("/v1/providers/models", { body });
		},

		createProvider(body: SaveProviderRequest): Promise<Provider> {
			return client.request("/v1/providers", { body });
		},

		updateProvider(id: string, body: SaveProviderRequest): Promise<Provider> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},

		deleteProvider(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}`, { method: "DELETE" });
		},

		/** `model` names one slot; without it the provider's default model is the one checked. */
		testProvider(id: string, model?: string): Promise<{ ok: boolean }> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/test`, {
				body: model ? { model } : {},
			});
		},

		/**
		 * One real sentence through one saved provider, naming the model it used and the upstream's
		 * own status and body when it fails (reviews/20261129-scene-models DESIGN.md §二).
		 */
		testProviderModel(id: string, model?: string): Promise<ProviderTestResult> {
			return client.request(`/v1/models/providers/${encodeURIComponent(id)}/test`, {
				body: model ? { model } : {},
			});
		},

		/** What a delete would affect: the scenes, Bots and task sessions that answer with this provider. */
		providerReferences(id: string): Promise<ProviderReferencesResponse> {
			return client.request(`/v1/models/providers/${encodeURIComponent(id)}/references`);
		},

		setDefaultProvider(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/default`, { body: {} });
		},

		setDefaultModelOrder(modelOrder: string[] | null): Promise<ProviderList> {
			return client.request("/v1/models/default-order", { method: "PUT", body: { modelOrder } });
		},

		/** Which of the provider's models it answers with; the server keeps it in `default_model`. */
		updateProviderDefaultModel(id: string, model: string): Promise<{ ok: true }> {
			return client.request(`/v1/providers/${encodeURIComponent(id)}/default-model`, { body: { model } });
		},

		// The server's names for the same scene routes (packages/agent/host and the scene tests use
		// them). `sceneEndpoints` in scenes.ts keeps the client's names; both work on the same paths.

		/** The five scenes with their model choice and what each resolves to right now. */
		listScenes(): Promise<SceneList> {
			return client.request("/v1/models/scenes");
		},

		/** Save one scene: `choice` null follows the fallback model; `payer` quota only for memory/proactive. */
		saveScene(scene: Scene, body: SaveSceneRequest): Promise<SceneModel> {
			return client.request(`/v1/models/scenes/${encodeURIComponent(scene)}`, { method: "PUT", body });
		},

		/** One real sentence through a provider's adapter; reports model, first-token time and upstream error. */
		probeProvider(id: string, model?: string): Promise<ProviderTestResult> {
			return client.request(`/v1/models/providers/${encodeURIComponent(id)}/test`, {
				body: model ? { model } : {},
			});
		},

		/** One task session's own model choice and what it resolves to now. */
		getTaskSession(id: string): Promise<TaskSessionModel> {
			return client.request(`/v1/models/task-sessions/${encodeURIComponent(id)}`);
		},

		/** Set a task session's own model choice; null follows the Bot, scene and fallback model. */
		saveTaskSession(id: string, choice: string | null): Promise<TaskSessionModel> {
			return client.request(`/v1/models/task-sessions/${encodeURIComponent(id)}`, {
				method: "PUT",
				body: { choice },
			});
		},
	};
}
