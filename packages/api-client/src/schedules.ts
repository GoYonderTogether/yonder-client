import type {
	CreateScheduleRequest,
	Schedule,
	ScheduleListResponse,
	ScheduleRun,
	UpdateScheduleRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

export function scheduleEndpoints(client: ApiClient) {
	return {
		schedules(): Promise<ScheduleListResponse> {
			return client.request("/v1/schedules");
		},
		schedule(id: string): Promise<Schedule> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}`);
		},
		scheduleRuns(id: string, before: string): Promise<{ items: ScheduleRun[]; before: string | null }> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}/runs?before=${encodeURIComponent(before)}`);
		},
		createSchedule(body: CreateScheduleRequest): Promise<Schedule> {
			return client.request("/v1/schedules", { body });
		},
		updateSchedule(id: string, body: UpdateScheduleRequest): Promise<Schedule> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},
		pauseSchedule(id: string): Promise<Schedule> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}/pause`, { body: {} });
		},
		resumeSchedule(id: string): Promise<Schedule> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}/resume`, { body: {} });
		},
		deleteSchedule(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
	};
}
