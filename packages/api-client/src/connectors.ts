import type {
	Attachment,
	ClientEvent,
	ConfirmConnectorRequest,
	ConnectorCatalogResponse,
	ConnectorCommandResult,
	ConnectorFileDownload,
	ConnectorFilePreviewRequest,
	ConnectorFilePreviewStatus,
	ConnectorFileTextPage,
	ConnectorFollowUpsResponse,
	ConnectorInstance,
	ConnectorListResponse,
	ConnectorRequestDevicesResponse,
	ConnectorRequestView,
	CreateConnectorRequest,
	CustomConnectorManifest,
	LocalConfirmHandoffRequest,
	LocalConfirmHandoffResponse,
	UpdateConnectorRequest,
} from "@yonder/protocol";
import { type ApiClient, ApiError, type ApiResponse, NetworkError } from "./client.ts";
import { uploadFile } from "./direct-upload.ts";

export type ConnectorFileContent =
	| ConnectorFilePreviewStatus
	| ConnectorFileTextPage
	| ConnectorFileDownload
	| { kind: "file"; sha256: string; name: string; blob: Blob };

export interface ExternalApproval {
	id: string;
	conversationId: string;
	providerId: string;
	providerName: string;
	host: string;
	toolName: string;
	arguments: Record<string, unknown>;
	description: string;
	expiresAt: string;
}

export interface ExternalConnector {
	id: "amap" | "mcdonalds" | "luckin" | "notion" | "hackernews" | `mcp_${string}`;
	host?: string;
	toolCount?: number;
	tools?: Array<{ name: string; description: string; requiresConfirmation: boolean }>;
	name: string;
	connected: boolean;
	needsCredential: boolean;
}

/** Connectors and the results a local connector reports back. */
export function connectorEndpoints(client: ApiClient) {
	return {
		externalConnectors(): Promise<{ items: ExternalConnector[] }> {
			return client.request("/v1/connectors/external");
		},
		importExternalConnector(body: {
			name?: string;
			url: string;
			token?: string;
		}): Promise<{ ok: true; item: ExternalConnector }> {
			return client.request("/v1/connectors/external/import", { body });
		},
		externalApprovals(conversationId: string, signal: AbortSignal): Promise<{ items: ExternalApproval[] }> {
			return client.request(`/v1/connectors/external/approvals?conversationId=${encodeURIComponent(conversationId)}`, {
				signal,
			});
		},
		decideExternalApproval(
			id: string,
			conversationId: string,
			decision: "approve" | "reject",
		): Promise<{ ok: true; status: "rejected" | "completed" | "failed" | "outcome_unknown"; result?: unknown }> {
			return client.request(`/v1/connectors/external/approvals/${encodeURIComponent(id)}`, {
				body: { conversationId, decision },
				retried: true,
			});
		},
		changeExternalConnector(
			id: ExternalConnector["id"],
			action: "connect" | "disconnect",
			credential?: string,
		): Promise<{ ok: true }> {
			return client.request(`/v1/connectors/external/${encodeURIComponent(id)}/${action}`, {
				body: action === "connect" && credential ? { credential } : {},
			});
		},
		customConnectorDetails(id: string): Promise<{
			manifest: CustomConnectorManifest;
			readAt: string | null;
			readOk: boolean | null;
			pollAt: string | null;
			pollFailed: boolean | null;
			pollCount: number | null;
			sourceSyncedAt?: string | null;
			sourceFailedAt?: string | null;
			historyPending?: boolean | null;
			lastEventAt: string | null;
		}> {
			return client.request(`/v1/connectors/custom/${encodeURIComponent(id)}`);
		},
		connectorFollowUps(signal?: AbortSignal): Promise<ConnectorFollowUpsResponse> {
			return client.request("/v1/connectors/follow-ups", signal ? { signal } : undefined);
		},
		connectorRequest(id: string): Promise<ConnectorRequestView> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}`);
		},
		confirmConnectorRequest(id: string, body: ConfirmConnectorRequest): Promise<ConnectorRequestView> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/confirm`, { body });
		},
		cancelConnectorRequest(id: string): Promise<ConnectorRequestView> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/cancel`, { body: {} });
		},
		continueConnectorRequest(id: string): Promise<ConnectorRequestView> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/continue`, { method: "POST" });
		},
		/** The target device's session reports a failed local grant; other sessions get 403. */
		failConnectorRequest(id: string, error: string, dispatchSeq?: number): Promise<ConnectorRequestView> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/fail`, { body: { error, dispatchSeq } });
		},
		connectorRequestDevices(id: string): Promise<ConnectorRequestDevicesResponse> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/devices`);
		},
		handoffLocalConnectorRequest(id: string, body: LocalConfirmHandoffRequest): Promise<LocalConfirmHandoffResponse> {
			return client.request(`/v1/connector-requests/${encodeURIComponent(id)}/handoff-local`, { body });
		},
		connectorCatalog(apple = false, android = false, appleFiles = false): Promise<ConnectorCatalogResponse> {
			return client.request(connectorUrl("/v1/connectors/catalog", apple, android, appleFiles));
		},
		connectors(
			apple = false,
			android = false,
			appleFiles = false,
			appleLocation = false,
		): Promise<ConnectorListResponse> {
			return client.request(connectorUrl("/v1/connectors", apple, android, appleFiles, appleLocation));
		},
		createConnector(body: CreateConnectorRequest): Promise<ConnectorInstance> {
			return client.request("/v1/connectors", { body });
		},
		deleteConnector(id: string): Promise<{ ok: true }> {
			return client.request(`/v1/connectors/${encodeURIComponent(id)}`, { method: "DELETE" });
		},
		updateConnector(id: string, body: UpdateConnectorRequest): Promise<ConnectorInstance> {
			return client.request(`/v1/connectors/${encodeURIComponent(id)}`, { method: "PATCH", body });
		},
		async connectorFilePreview(
			id: string,
			body: ConnectorFilePreviewRequest,
			signal?: AbortSignal,
		): Promise<ConnectorFileContent> {
			const response = await client.request<ApiResponse>(`/v1/connectors/${encodeURIComponent(id)}/file-preview`, {
				body,
				responseType: "response",
				...(signal ? { signal } : {}),
			});
			const sha256 = response.headers?.get("x-yonder-file-sha256");
			if (sha256 === null || sha256 === undefined)
				return (await response.json()) as ConnectorFilePreviewStatus | ConnectorFileTextPage | ConnectorFileDownload;
			const name = /filename\*=UTF-8''([^;]+)/i.exec(response.headers?.get("content-disposition") ?? "")?.[1];
			if (!name || !/^[a-f0-9]{64}$/.test(sha256)) {
				await response.body?.cancel?.();
				throw new ApiError({ code: "upstream_unavailable", status: 502, message: "invalid file response" });
			}
			return { kind: "file", sha256, name: decodeURIComponent(name), blob: await response.blob() };
		},
		acknowledgeConnectorFilePreview(
			id: string,
			receipt: string,
			sha256: string,
			signal?: AbortSignal,
		): Promise<{ ok: true }> {
			return client.request(
				`/v1/connectors/${encodeURIComponent(id)}/file-preview/${encodeURIComponent(receipt)}/ack`,
				{ body: { sha256 }, ...(signal ? { signal } : {}) },
			);
		},
		uploadConnectorAttachment(
			commandId: string,
			file: File,
			signal: AbortSignal,
			previewSha256?: string,
		): Promise<Attachment> {
			return uploadFile(client, `/v1/connector-commands/${encodeURIComponent(commandId)}/attachment`, file, signal, {
				previewSha256,
			});
		},
		transcribeConnectorAudio(commandId: string, file: File, signal: AbortSignal): Promise<{ text: string }> {
			const form = new FormData();
			form.set("file", file);
			return client.request(`/v1/connector-commands/${encodeURIComponent(commandId)}/transcription`, {
				raw: { bytes: form },
				signal,
			});
		},
		submitShellJob(
			body: Extract<ClientEvent, { type: "shell.job.finished" }> & { revision: number },
			signal: AbortSignal,
		): Promise<{ ok: true }> {
			return client.request("/v1/connectors/shell-jobs/finished", { body, signal });
		},
		async submitConnectorResult(
			commandId: string,
			body: ConnectorCommandResult,
			receipt?: { signal: AbortSignal; expiresAt: number; stillAllowed: () => boolean },
		): Promise<{ ok: true }> {
			const send = () =>
				client.request<{ ok: true }>(`/v1/connector-commands/${encodeURIComponent(commandId)}/result`, {
					body,
					...(receipt ? { signal: receipt.signal } : {}),
				});
			if (!receipt) return send();
			const checkSession = client.captureSession();
			try {
				return await send();
			} catch (error) {
				// The server settles this command ID once. Resend only its existing receipt,
				// never the operation, and stop on any HTTP response (including 410).
				const retryMs = 250;
				if (!(error instanceof NetworkError) || receipt.signal.aborted || !(Date.now() + retryMs < receipt.expiresAt))
					throw error;
				await new Promise((resolve) => setTimeout(resolve, retryMs));
				checkSession();
				if (receipt.signal.aborted || Date.now() >= receipt.expiresAt || !receipt.stillAllowed()) throw error;
				return send();
			}
		},
	};
}

function connectorUrl(
	path: string,
	apple: boolean,
	android: boolean,
	appleFiles: boolean,
	appleLocation = false,
): string {
	const query = new URLSearchParams();
	if (apple) {
		query.set("apple", "2");
		if (appleLocation) query.set("appleLocation", "1");
		if (appleFiles) query.set("appleFiles", "1");
		query.set("appleContacts", "1");
		query.set("appleContactActions", "1");
		query.set("appleReminders", "1");
		query.set("appleNotesWrite", "1");
		query.set("appleMacApps", "1");
		query.set("appleAlarms", "1");
	}
	if (android) query.set("android", "1");
	return query.size ? `${path}?${query}` : path;
}
