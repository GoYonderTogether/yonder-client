import type {
	SaveSceneRequest,
	Scene,
	SceneList,
	SceneModel,
	TaskSessionModel,
	UpdateTaskSessionModelRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

/** Per-scene model choices (docs/design/27-场景模型.md §五). */
export function sceneEndpoints(client: ApiClient) {
	return {
		scenes(): Promise<SceneList> {
			return client.request("/v1/models/scenes");
		},

		/** Absent fields keep their current value; the answer is the one scene, as the server saved it. */
		updateScene(scene: Scene, body: SaveSceneRequest): Promise<SceneModel> {
			return client.request(`/v1/models/scenes/${encodeURIComponent(scene)}`, { method: "PUT", body });
		},

		taskSessionModel(itemId: string): Promise<TaskSessionModel> {
			return client.request(`/v1/models/task-sessions/${encodeURIComponent(itemId)}`);
		},

		updateTaskSessionModel(itemId: string, body: UpdateTaskSessionModelRequest): Promise<TaskSessionModel> {
			return client.request(`/v1/models/task-sessions/${encodeURIComponent(itemId)}`, { method: "PUT", body });
		},
	};
}
