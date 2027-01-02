import type {
	AnswerMemoryQuestionRequest,
	CustomRecordView,
	EntityContactKind,
	EntityProfile,
	MemoryDayPage,
	MemoryEntry,
	MemoryFileContent,
	MemoryFileList,
	MemoryFileRevisionList,
	MemoryFolderList,
	MemoryOrganizationResponse,
	MoveMemoryFileRequest,
	OwnerUnderstandingResponse,
	PersonIdentity,
	PersonLinkDecision,
	PersonSummary,
	RevertMemoryFileRequest,
	ReviewMemoryOrganizationRequest,
	UpdateMemoryFileProtectionRequest,
	UpdateMemoryFileRequest,
	UpdateMemoryFileVisibilityRequest,
	UpdateMemoryRequest,
} from "@yonder/protocol";
import type { ApiClient } from "./client.ts";

const filesPath = "/v1/memory/files";
const organizationPath = "/v1/me/social/organization";

export function memoryEndpoints(client: ApiClient) {
	return {
		memoryRecord(eventId: string, signal?: AbortSignal): Promise<{ record: CustomRecordView }> {
			return client.request(`/v1/memory/records/${encodeURIComponent(eventId)}`, signal ? { signal } : undefined);
		},
		memoryRecords(
			filters: { threadId?: string; senderId?: string; before?: string },
			signal?: AbortSignal,
		): Promise<{ records: CustomRecordView[]; nextBefore?: string }> {
			const query = new URLSearchParams(filters);
			return client.request(`/v1/memory/records${query.size ? `?${query}` : ""}`, signal ? { signal } : undefined);
		},
		memoryUnderstanding(signal?: AbortSignal): Promise<OwnerUnderstandingResponse> {
			return client.request("/v1/memory/understanding", signal ? { signal } : undefined);
		},
		/**
		 * Newest days first; pass the previous page's `nextCursor` for older days. `timeZone` is the
		 * device's IANA zone, which decides which calendar day an event belongs to.
		 * Opt in to nested spans when the caller can render the parent card.
		 */
		memoryDays(cursor?: string, timeZone?: string, options?: { spans?: boolean }): Promise<MemoryDayPage> {
			const query: string[] = [];
			if (cursor) query.push(`cursor=${encodeURIComponent(cursor)}`);
			if (timeZone) query.push(`tz=${encodeURIComponent(timeZone)}`);
			if (options?.spans) query.push("spans=1");
			const search = query.join("&");
			return client.request(`/v1/memory/days${search ? `?${search}` : ""}`);
		},
		memoryEntry(
			id: string,
			source?: { meetingId: string; personId: string },
			signal?: AbortSignal,
		): Promise<MemoryEntry> {
			const query = source
				? `?meetingId=${encodeURIComponent(source.meetingId)}&personId=${encodeURIComponent(source.personId)}`
				: "";
			return client.request(`/v1/memory/entries/${encodeURIComponent(id)}${query}`, signal ? { signal } : undefined);
		},
		updateMemory(id: string, patch: UpdateMemoryRequest): Promise<MemoryEntry> {
			return client.request(`/v1/memory/entries/${encodeURIComponent(id)}`, { method: "PATCH", body: patch });
		},
		deleteMemory(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/memory/entries/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
		/** The owner's answer to an entry's question; the server keeps it as a stated fact. */
		answerMemoryQuestion(id: string, body: AnswerMemoryQuestionRequest): Promise<MemoryEntry> {
			return client.request(`/v1/memory/entries/${encodeURIComponent(id)}/answer`, { method: "POST", body });
		},
		memoryFiles(prefix?: string): Promise<MemoryFileList> {
			return client.request(prefix ? `${filesPath}?prefix=${encodeURIComponent(prefix)}` : filesPath);
		},
		/** Every folder the account has, with the name the owner reads (D1, README 2026-11-25 6.2). */
		memoryFolders(): Promise<MemoryFolderList> {
			return client.request("/v1/memory/folders");
		},
		memoryOrganization(): Promise<MemoryOrganizationResponse> {
			return client.request(organizationPath);
		},
		reviewMemoryOrganization(body: ReviewMemoryOrganizationRequest): Promise<MemoryOrganizationResponse> {
			return client.request(organizationPath, { method: "POST", body });
		},
		memoryFile(path: string): Promise<MemoryFileContent> {
			return client.request(`${filesPath}/content?path=${encodeURIComponent(path)}`);
		},
		updateMemoryFile(body: UpdateMemoryFileRequest): Promise<{ ok: true }> {
			return client.request(`${filesPath}/content`, { method: "PUT", body });
		},
		updateMemoryFileVisibility(body: UpdateMemoryFileVisibilityRequest): Promise<{ ok: true }> {
			return client.request(`${filesPath}/visibility`, { method: "PATCH", body });
		},
		updateMemoryFileProtection(body: UpdateMemoryFileProtectionRequest): Promise<{ ok: true }> {
			return client.request(`${filesPath}/protection`, { method: "PATCH", body });
		},
		deleteMemoryFile(path: string): Promise<{ ok: true }> {
			return client.request(`${filesPath}?path=${encodeURIComponent(path)}`, { method: "DELETE" });
		},
		memoryFileRevisions(path: string): Promise<MemoryFileRevisionList> {
			return client.request(`${filesPath}/revisions?path=${encodeURIComponent(path)}`);
		},
		moveMemoryFile(body: MoveMemoryFileRequest): Promise<{ ok: true }> {
			return client.request(`${filesPath}/move`, { method: "POST", body });
		},
		revertMemoryFile(body: RevertMemoryFileRequest): Promise<{ ok: true }> {
			return client.request(`${filesPath}/revert`, { method: "POST", body });
		},
		/**
		 * `GET /v1/entities/:id`: the name, page and picture an `entity:<id>` link opens (02 链接).
		 * An old id of a merged entity answers with the survivor.
		 */
		entity(id: string): Promise<EntityProfile> {
			return client.request(`/v1/entities/${encodeURIComponent(id)}`);
		},
		people(query = ""): Promise<{ people: PersonSummary[] }> {
			const search = query.trim() ? `?query=${encodeURIComponent(query.trim())}` : "";
			return client.request(`/v1/people${search}`);
		},
		entityIdentity(id: string, reveal?: EntityContactKind): Promise<PersonIdentity> {
			const search = reveal ? `?contacts=${encodeURIComponent(reveal)}` : "";
			return client.request(`/v1/entities/${encodeURIComponent(id)}/identity${search}`);
		},
		updateEntityLink(id: string, body: PersonLinkDecision): Promise<PersonIdentity> {
			return client.request(`/v1/entities/${encodeURIComponent(id)}/links`, { body });
		},
	};
}
