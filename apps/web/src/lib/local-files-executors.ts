import type { ConnectorCommand, ConnectorCommandResult } from "@yonder/protocol";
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

const APPLE_ATTACHMENT_OPERATIONS = new Set([
	"apple_notes_attachment_read",
	"apple_voice_memos_read",
	"apple_voice_memos_transcribe",
]);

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

	if (APPLE_ATTACHMENT_OPERATIONS.has(operation)) {
		const { id, attachmentId } = args ?? {};
		if (!id || (operation === "apple_notes_attachment_read" && !attachmentId)) throw new Error("path_invalid");
		const file = await executeAppleResourceFile(context, native);
		if (!stillAllowed()) throw new Error("cancelled");
		state.upload = new AbortController();
		if (operation === "apple_voice_memos_transcribe") {
			const { text } = await api.transcribeConnectorAudio(command.id, file, state.upload.signal);
			return { ok: true, result: { kind: operation, id, text } };
		}
		const attachment = await api.uploadConnectorAttachment(command.id, file, state.upload.signal);
		return {
			ok: true,
			result:
				operation === "apple_notes_attachment_read" && attachmentId
					? { kind: operation, id, attachmentId, attachment }
					: { kind: "apple_voice_memos_read", id, attachment },
		};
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
