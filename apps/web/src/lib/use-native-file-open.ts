import type { ConnectorInstance } from "@yonder/protocol";
import { useData, usePerson } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { prepareLocalFilePreview } from "./local-file-preview.ts";
import { invokeLocalFiles, localFilesSupported, useLocalFilesContext } from "./local-files.ts";
import {
	isNativeIosViewerSupported,
	nativeViewerModeForPath,
	tryOpenRemoteFileNatively,
} from "./native-remote-file.ts";

// Rust validates the grant and file type again and keeps small inline media in the existing reader.
const macPreview =
	/\.(xls|pptx?|pages|numbers|key|rtf|odt|tiff?|jp2|icns|ico|psd|tga|ppm|hdr|exr|aiff?|aac|caf|mpg|mpeg|3gp|ts)$/i;
const macLarge = /\.(xlsx|mp4|mov|m4v|mp3|m4a|wav|pdf|jpe?g|png|heic)$/i;

export function useNativeFileOpen() {
	const { api } = useData();
	const ownerId = usePerson()?.id;
	const context = useLocalFilesContext();
	const pending = useRef<AbortController | undefined>(undefined);
	useEffect(() => () => pending.current?.abort(), []);

	return (source: ConnectorInstance, path: string, knownFile = false) => {
		if (isNativeIosViewerSupported() && nativeViewerModeForPath(path, knownFile)) {
			return tryOpenRemoteFileNatively({ api, ownerId, source, path, knownFile });
		}
		if (
			!localFilesSupported() ||
			!/Macintosh/i.test(navigator.userAgent) ||
			!context ||
			context.ownerId !== ownerId ||
			context.deviceId !== source.deviceId ||
			source.connectorId !== "local-files" ||
			(!macPreview.test(path) && !macLarge.test(path))
		)
			return;

		pending.current?.abort();
		const controller = new AbortController();
		pending.current = controller;
		const request = { context, connectionId: source.id, revision: source.revision, path };
		const eligible = macLarge.test(path)
			? invokeLocalFiles<boolean>("local_files_preview_large", request).catch(() => false)
			: Promise.resolve(true);
		return eligible.then(async (show) => {
			controller.signal.throwIfAborted();
			if (!show) return { handled: false };
			const { items } = await api.connectors();
			await prepareLocalFilePreview(context, source, items, controller.signal);
			controller.signal.throwIfAborted();
			const handled = await invokeLocalFiles<boolean>("local_files_quicklook", request);
			controller.signal.throwIfAborted();
			return { handled };
		});
	};
}
