import type {
	CreatePersonalRecordRequest,
	PersonalRecord,
	PersonalRecordPage,
	PersonalRecordQuery,
	UpdatePersonalRecordRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

const base = "/v1/memory/personal-records";
const recordPath = (id: string) => `${base}/${encodeURIComponent(id)}`;

export function recordEndpoints(client: ApiClient) {
	return {
		records(query: PersonalRecordQuery = {}, signal?: AbortSignal): Promise<PersonalRecordPage> {
			const params = new URLSearchParams();
			for (const [key, value] of Object.entries(query))
				if (value !== undefined && value !== "") params.set(key, String(value));
			return client.request(params.size ? `${base}?${params}` : base, signal ? { signal } : undefined);
		},
		record(id: string, signal?: AbortSignal): Promise<PersonalRecord> {
			return client.request(recordPath(id), signal ? { signal } : undefined);
		},
		createRecord(body: CreatePersonalRecordRequest): Promise<PersonalRecord> {
			return client.request(base, { method: "POST", body });
		},
		updateRecord(id: string, body: UpdatePersonalRecordRequest): Promise<{ ok: true }> {
			return client.request(recordPath(id), { method: "PATCH", body });
		},
		deleteRecord(id: string): Promise<{ ok: true }> {
			return client.request(recordPath(id), { method: "DELETE" });
		},
	};
}
