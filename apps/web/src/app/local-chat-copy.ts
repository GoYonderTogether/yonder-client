import type { Attachment, Conversation, SendMessageRequest } from "@yonder/protocol";
import type { OutgoingFile } from "@yonder/ui-data";
import type { LocalFilesContext } from "../lib/local-files.ts";
import type { DraftFile } from "./draft-file.ts";

const LOCAL_COPY_PREFIX = "~/Yonder/";
const SAFE_RANDOM_ID = /^[A-Za-z0-9_-]+$/;
const SAFE_CONNECTION_ID = /^[A-Za-z0-9._-]+$/;

function isControlCharCode(code: number): boolean {
	return code <= 0x1f || code === 0x7f;
}

function hasControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		if (isControlCharCode(value.charCodeAt(i))) return true;
	}
	return false;
}

function stripControlChars(value: string): string {
	let result = "";
	let inControl = false;
	for (let i = 0; i < value.length; i += 1) {
		if (isControlCharCode(value.charCodeAt(i))) {
			if (!inControl) {
				result += " ";
				inControl = true;
			}
			continue;
		}
		inControl = false;
		result += value[i];
	}
	return result;
}

export interface LocalFilesConnectorLike {
	id: string;
	connectorId: string;
	scope: string;
	deviceId?: string | null | undefined;
	status: string;
}

export type LocalFilesInvoker = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export type LocalCopyInput<T extends SendMessageRequest> = T & {
	attachments: Attachment[];
	files?: OutgoingFile[];
	attachmentIds?: string[];
};

export type LocalCopyPreparedInput<T extends SendMessageRequest> = Omit<
	LocalCopyInput<T>,
	"files" | "attachments" | "attachmentIds" | "body"
> & {
	attachments: Attachment[];
	body: string;
};

export function canUseLocalChatCopy({
	supported,
	localContext,
	personId,
	creating,
	task,
	localTask,
	target,
	hasBot,
}: {
	supported: boolean;
	localContext: LocalFilesContext | null | undefined;
	personId: string | undefined;
	creating: boolean;
	task: string | null;
	localTask: boolean;
	target: Pick<Conversation, "kind" | "visit"> | undefined;
	hasBot: boolean;
}): boolean {
	return Boolean(
		supported &&
			localContext?.ownerId &&
			localContext.deviceId &&
			localContext.sessionId &&
			personId &&
			personId === localContext.ownerId &&
			!creating &&
			!task &&
			!localTask &&
			target?.kind === "direct" &&
			!target.visit &&
			hasBot,
	);
}

export function resolveLocalCopyMode({
	guarded = false,
	eligible,
	connectorsLoaded,
	connectionId,
	connectionOffline = false,
	files,
}: {
	guarded?: boolean;
	eligible: boolean;
	connectorsLoaded: boolean;
	connectionId: string | null;
	connectionOffline?: boolean;
	files: readonly Pick<DraftFile, "voiceTranscript" | "localCopyOnly">[];
}): "ready" | "blocked" | undefined {
	const hasLocalCopyOnly = files.some((file) => file.localCopyOnly);
	const hasPlain = files.some((file) => file.voiceTranscript === undefined);
	const hasVoice = files.some((file) => file.voiceTranscript !== undefined);
	if (hasVoice) {
		if (hasLocalCopyOnly) return "blocked";
		if (guarded && hasPlain && (!eligible || !connectorsLoaded || connectionOffline)) return "blocked";
		return undefined;
	}
	if (!eligible) return guarded || hasLocalCopyOnly ? "blocked" : undefined;
	if (!connectorsLoaded || connectionOffline) return "blocked";
	if (connectionId) return "ready";
	return hasLocalCopyOnly ? "blocked" : undefined;
}

export function isSafeConnectionId(value: unknown): value is string {
	return typeof value === "string" && SAFE_CONNECTION_ID.test(value) && value !== "." && value !== "..";
}

function isMatchingLocalFilesConnection(connector: LocalFilesConnectorLike, context: LocalFilesContext): boolean {
	return (
		connector.connectorId === "local-files" && connector.scope === "device" && connector.deviceId === context.deviceId
	);
}

export function findLocalFilesConnection(
	connectors: readonly LocalFilesConnectorLike[] | undefined,
	context: LocalFilesContext | null | undefined,
): string | null {
	if (!connectors || !context?.ownerId || !context.deviceId) return null;
	const found = connectors.find(
		(connector) =>
			isMatchingLocalFilesConnection(connector, context) &&
			connector.status === "online" &&
			isSafeConnectionId(connector.id),
	);
	return found ? found.id : null;
}

export function hasLocalFilesConnection(
	connectors: readonly LocalFilesConnectorLike[] | undefined,
	context: LocalFilesContext | null | undefined,
): boolean {
	if (!connectors || !context?.ownerId || !context.deviceId) return false;
	return connectors.some((connector) => isMatchingLocalFilesConnection(connector, context));
}

export function validateLocalCopyPath(value: unknown): string {
	if (typeof value !== "string") throw new Error("local_chat_copy_invalid_path");
	if (value.length === 0 || value.length > 1024) throw new Error("local_chat_copy_invalid_path");
	if (value !== value.trim()) throw new Error("local_chat_copy_invalid_path");
	if (!value.startsWith(LOCAL_COPY_PREFIX)) throw new Error("local_chat_copy_invalid_path");
	if (value.includes("\\") || hasControlChars(value)) throw new Error("local_chat_copy_invalid_path");

	const parts = value.slice(LOCAL_COPY_PREFIX.length).split("/");
	if (parts.length !== 2) throw new Error("local_chat_copy_invalid_path");

	const [id, fileName] = parts;
	if (!id || !SAFE_RANDOM_ID.test(id)) throw new Error("local_chat_copy_invalid_path");
	if (!fileName || fileName.trim().length === 0 || fileName === "." || fileName === "..") {
		throw new Error("local_chat_copy_invalid_path");
	}

	return value;
}

export function escapeMarkdownLinkLabel(label: string): string {
	const cleaned = stripControlChars(label).trim() || "file";
	return cleaned.replace(/[\\[\]()<>`]/g, "\\$&");
}

export function formatLocalCopyLink(connectionId: string, path: string): string {
	if (!isSafeConnectionId(connectionId)) throw new Error("local_chat_copy_invalid_connection");
	const safePath = validateLocalCopyPath(path);
	const fileName = safePath.slice(safePath.lastIndexOf("/") + 1);
	const encoded = encodeURIComponent(safePath).replaceAll("(", "%28").replaceAll(")", "%29");
	return `[${escapeMarkdownLinkLabel(fileName)}](yonder-file:${connectionId}/${encoded})`;
}

export function appendLocalCopyLinks(body: string, links: readonly string[]): string {
	if (links.length === 0) return body;
	const block = links.join("\n");
	if (body.trim().length === 0) return block;
	return `${body.replace(/\s+$/, "")}\n\n${block}`;
}

/** Only the exact trailing block emitted by appendLocalCopyLinks is an attachment list. */
export function splitLocalCopyLinks(body: string) {
	if (!body.endsWith(")") || !body.includes("](yonder-file:")) return;
	const boundary = body.lastIndexOf("\n\n");
	const lines = body.slice(boundary < 0 ? 0 : boundary + 2).split("\n");
	const files = [];
	for (const line of lines) {
		const target = /\]\(yonder-file:([^/]+)\/([^)]*)\)$/.exec(line);
		if (!target?.[1] || !target[2]) return;
		const connectionId = target[1];
		try {
			const path = decodeURIComponent(target[2]);
			if (!/^~\/Yonder\/[0-9a-f]{32}\/[^/]+$/.test(path) || formatLocalCopyLink(connectionId, path) !== line) return;
			files.push({ connectionId, path, name: path.slice(path.lastIndexOf("/") + 1) });
		} catch {
			return;
		}
	}
	return { body: boundary < 0 ? "" : body.slice(0, boundary), files };
}

export function blobToBase64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error ?? new Error("local_chat_copy_read_failed"));
		reader.onabort = () => reject(new Error("local_chat_copy_read_aborted"));
		reader.onload = () => {
			if (typeof reader.result !== "string") {
				reject(new Error("local_chat_copy_read_invalid"));
				return;
			}
			const comma = reader.result.indexOf(",");
			if (!reader.result.startsWith("data:") || comma === -1) {
				reject(new Error("local_chat_copy_read_invalid"));
				return;
			}
			resolve(reader.result.slice(comma + 1));
		};
		reader.readAsDataURL(blob);
	});
}

export async function prepareLocalCopyInput<T extends SendMessageRequest>(
	input: LocalCopyInput<T>,
	{
		context,
		connectionId,
		invoke,
	}: {
		context: LocalFilesContext | null | undefined;
		connectionId: string | null | undefined;
		invoke: LocalFilesInvoker;
	},
): Promise<LocalCopyPreparedInput<T>> {
	if (!context?.ownerId || !context.deviceId || !context.sessionId) {
		throw new Error("local_chat_copy_context_missing");
	}
	if (!connectionId) {
		throw new Error("local_files_unavailable");
	}
	if (!isSafeConnectionId(connectionId)) {
		throw new Error("local_chat_copy_invalid_connection");
	}
	const files = input.files ?? [];
	if (files.length === 0) {
		throw new Error("local_chat_copy_empty_files");
	}
	const links: string[] = [];
	for (const file of files) {
		const bytesBase64 = await blobToBase64(file.blob);
		const copiedPath = await invoke<string>("local_chat_copy", {
			context,
			connectionId,
			name: file.name,
			bytesBase64,
		});
		links.push(formatLocalCopyLink(connectionId, copiedPath));
	}
	const { files: _files, attachments: _attachments, attachmentIds: _attachmentIds, body, ...rest } = input;
	return {
		...rest,
		body: appendLocalCopyLinks(body, links),
		attachments: [] as Attachment[],
	};
}
