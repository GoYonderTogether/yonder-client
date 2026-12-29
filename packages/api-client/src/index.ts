/**
 * `@yonder/api-client` — the typed client for the gateway. One `request` function holds the
 * credentials, headers, error shape and the single refresh-and-retry; the endpoint table is a thin
 * typed wrapper over it.
 */

export type { Inspiration } from "./account.ts";
export type { ApiClientOptions, ApiResponse, BackgroundTasks, RequestOptions, TokenStore } from "./client.ts";
export { ApiClient, ApiError, isStorageLimitError, NetworkError } from "./client.ts";
export type { ConnectorFileContent, ExternalApproval, ExternalConnector } from "./connectors.ts";
export type { LocationPolicy, LocationSample } from "./device-location.ts";
export type { Endpoints, SessionSummary } from "./endpoints.ts";
export { createEndpoints } from "./endpoints.ts";
export { isClientRecordingId, MEETING_RECEIPT_BATCH_SIZE, type MeetingReceipt } from "./meetings.ts";
export type { StorageQuota, UsageRunFilter } from "./quota.ts";
export { ATTACHMENT_MAX_BYTES, fetchStorageQuota, formatStorageBytes } from "./quota.ts";
