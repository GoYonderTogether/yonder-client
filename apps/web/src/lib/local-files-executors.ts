import {
	APPLE_OPERATIONS,
	type ConnectorCommand,
	type ConnectorCommandResult,
	isAppleConnector,
} from "@yonder/protocol";
import type { useApi } from "@yonder/ui-data";
import { executeAppleResource, executeAppleResourceFile } from "./apple-resources.ts";
import { executeBrowser, isBrowserCommand } from "./browser.ts";
import { executeDesktop } from "./desktop.ts";
import { startPreviewTiming } from "./file-preview-timing.ts";
import { executeLocalFilePreview } from "./local-file-preview.ts";
import { invokeLocalFiles, type LocalFilesContext } from "./local-files.ts";
import { CONNECTOR_ERRORS } from "./local-files-errors.ts";
import type { PendingCommand } from "./local-files-runtime-types.ts";
import { executeShell } from "./terminal.ts";

export const DESKTOP_OPERATIONS = new Set(["desktop_windows", "desktop_ax", "desktop_shot", "desktop_input"]);

export function toConnectorErrorResult(error: unknown): ConnectorCommandResult {
	const code = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		error: CONNECTOR_ERRORS.has(code) ? (code as "permission_denied") : "read_failed",
	};
}

export type CommandExecutionApi = Pick<
	ReturnType<typeof useApi>,
	"uploadConnectorAttachment" | "transcribeConnectorAudio"
>;

export async function runConnectorCommand({
	api,
	context,
	command,
	state,
	expiresAtMs,
	stillAllowed,
}: {
	api: CommandExecutionApi;
	context: LocalFilesContext;
	command: ConnectorCommand;
	state: PendingCommand;
	expiresAtMs: number;
	stillAllowed: () => boolean;
}): Promise<ConnectorCommandResult> {
	const { origin, ...nativeCommand } = command;
	const native = { ...nativeCommand, expiresAtMs };
	const { operation, args } = command;
	const appleCommand = command.connectorId?.startsWith("apple-") ?? false;

	if (!appleCommand) {
		if (operation === "asset_original" || operation === "file_preview") {
			const file = await executeLocalFilePreview(context, native);
			if (!stillAllowed()) throw new Error("cancelled");
			if (file.kind === "file") {
				state.upload = new AbortController();
				const finish = operation === "file_preview" && startPreviewTiming("source-upload");
				const attachment = await api.uploadConnectorAttachment(
					command.id,
					file.blob,
					state.upload.signal,
					operation === "file_preview" ? file.sha256 : undefined,
				);
				if (finish) finish();
				return {
					ok: true,
					result:
						operation === "asset_original"
							? { kind: operation, attachment }
							: { kind: "file", sha256: file.sha256, attachment },
				};
			}
			if (operation === "file_preview") return { ok: true, result: file };
			throw new Error("unsupported_file");
		}
		if (isBrowserCommand(operation)) return executeBrowser<ConnectorCommandResult>(context, { ...native, origin });
		if (operation === "shell" || operation === "shell_job")
			return executeShell<ConnectorCommandResult>(context, native);
		if (DESKTOP_OPERATIONS.has(operation)) return executeDesktop<ConnectorCommandResult>(context, native);
		return invokeLocalFiles<ConnectorCommandResult>("local_files_execute", { context, command: native });
	}

	if (!command.connectorId || !isAppleConnector(command.connectorId)) throw new Error("permission_denied");
	if (
		operation === "apple_photos_image"
			? command.connectorId !== "apple-photos"
			: !APPLE_OPERATIONS[command.connectorId].some((item) => item === operation)
	)
		throw new Error("permission_denied");

	const identity = appleOriginalIdentity(command);
	if (identity) {
		if (!stillAllowed()) throw new Error("cancelled");
		const file = await executeAppleResourceFile(context, native);
		if (!stillAllowed()) throw new Error("cancelled");
		state.upload = new AbortController();
		if (identity.kind === "apple_voice_memos_transcribe") {
			const { text } = await api.transcribeConnectorAudio(command.id, file, state.upload.signal);
			if (!stillAllowed()) throw new Error("cancelled");
			return { ok: true, result: { ...identity, text } };
		}
		const attachment = await api.uploadConnectorAttachment(command.id, file, state.upload.signal);
		if (!stillAllowed()) throw new Error("cancelled");
		return { ok: true, result: { ...identity, attachment } };
	}

	if (operation === "apple_photos_image") {
		const { id } = args ?? {};
		if (!id) throw new Error("path_invalid");
		const file = await executeAppleResourceFile(context, native);
		if (!stillAllowed()) throw new Error("cancelled");
		state.upload = new AbortController();
		const attachment = await api.uploadConnectorAttachment(command.id, file, state.upload.signal);
		return { ok: true, result: { kind: "apple_photos_image", id, attachment } };
	}

	return { ok: true, result: await executeAppleResource(context, native) };
}

// Validate before reading any bytes. The upload must retain its original source and identity.
function appleOriginalIdentity({ operation, args }: ConnectorCommand) {
	const { id, attachmentId, path, expectedHash } = args ?? {};
	switch (operation) {
		case "apple_files_read":
			if (!path) throw new Error("path_invalid");
			return { kind: operation, path } as const;
		case "apple_mail_attachment_read":
		case "apple_notes_attachment_read":
			if (!id || !attachmentId || (operation === "apple_mail_attachment_read" && !expectedHash))
				throw new Error("path_invalid");
			return { kind: operation, id, attachmentId } as const;
		case "apple_voice_memos_read":
			if (!id) throw new Error("path_invalid");
			return { kind: operation, id } as const;
		case "apple_voice_memos_transcribe":
			if (!id) throw new Error("path_invalid");
			return { kind: operation, id } as const;
		default:
			return undefined;
	}
}
