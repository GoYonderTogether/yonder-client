import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	ProviderReferencesResponse,
	ProviderTestResult,
	SaveSceneRequest,
	Scene,
	SceneList,
	SceneModel,
	TaskSessionModel,
	UpdateTaskSessionModelRequest,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/** Every scene's choice and the model it resolves to. `staleTime` is short: a scene edit shows at once. */
export function useSceneModels() {
	const api = useApi();
	return useQuery({ queryKey: keys.scenes(), queryFn: () => api.scenes(), staleTime: 15_000 });
}

/** One scene from the list, or undefined while it loads. */
export function sceneOf(data: SceneList | undefined, scene: Scene): SceneModel | undefined {
	return data?.scenes?.find((entry) => entry.scene === scene);
}

export function useSceneActions() {
	const api = useApi();
	const client = useQueryClient();
	// The scene list carries the payer, the effective model and the fallback state together, so one
	// write refreshes them all; the fallback list is a different endpoint and is left alone.
	const refresh = () => client.invalidateQueries({ queryKey: keys.scenes() });
	return {
		save: useMutation({
			mutationFn: ({ scene, body }: { scene: Scene; body: SaveSceneRequest }) => api.updateScene(scene, body),
			// The answer is the changed scene alone; it replaces its entry so the other four stay as they are.
			onSuccess: (result: SceneModel) => {
				client.setQueryData<SceneList>(keys.scenes(), (current) =>
					current
						? {
								scenes: current.scenes.map((entry) => (entry.scene === result.scene ? result : entry)),
							}
						: current,
				);
				void refresh();
				if (result.scene === "task") void client.invalidateQueries({ queryKey: keys.taskSessionModels() });
			},
		}),
	};
}

/** One saved provider's real answer: the model it used and how long the first token took, or the upstream's error. */
export function useProviderTest() {
	const api = useApi();
	return useMutation({
		mutationFn: ({ id, model }: { id: string; model?: string }): Promise<ProviderTestResult> =>
			api.testProviderModel(id, model),
	});
}

/** What a delete would affect. Loaded on demand, once the person is about to delete. */
export function useProviderReferences(id: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.providerReferences(id ?? ""),
		queryFn: (): Promise<ProviderReferencesResponse> => api.providerReferences(id ?? ""),
		enabled: Boolean(id),
		staleTime: 0,
		gcTime: 0,
	});
}

/** One task session's own model choice, the most specific layer above its Bot and the account. */
export function useTaskSessionModel(itemId: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.taskSessionModel(itemId ?? ""),
		queryFn: () => api.taskSessionModel(itemId ?? ""),
		enabled: Boolean(itemId),
		staleTime: 15_000,
	});
}

export function useTaskSessionModelSaving(itemId: string | null) {
	return useIsMutating({ mutationKey: keys.taskSessionModel(itemId ?? "") }) > 0;
}

export function useTaskSessionModelActions(itemId: string) {
	const api = useApi();
	const client = useQueryClient();
	const save = useMutation({
		mutationKey: keys.taskSessionModel(itemId),
		mutationFn: (body: UpdateTaskSessionModelRequest) => api.updateTaskSessionModel(itemId, body),
		onSuccess: (model: TaskSessionModel) => {
			client.setQueryData(keys.taskSessionModel(itemId), model);
			return client.invalidateQueries({ queryKey: keys.taskSessionModel(itemId) });
		},
	});
	return { save };
}
