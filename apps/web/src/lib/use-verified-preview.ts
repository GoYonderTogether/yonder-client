import { useCallback, useEffect, useRef, useState } from "react";
import { isNativeIosViewerSupported } from "./native-remote-file.ts";

type Original = { name: string; sha256: string; blob: Blob };

// Only the reader's verified, current original reaches this bridge. No signed URL or device
// path crosses IPC. Native rechecks the digest and format before it creates a temporary file.
export function useVerifiedPreview(file: Original | undefined, ready: boolean) {
	const original =
		file &&
		isNativeIosViewerSupported() &&
		/\.(xlsx?|pptx?|key|pages|numbers|mp4|m4v|mov)$/i.test(file.name) &&
		file.blob.size > 0 &&
		file.blob.size <= 20 * 1024 * 1024
			? file
			: undefined;
	const last = useRef<string | undefined>(undefined);
	const pending = useRef<AbortController | undefined>(undefined);
	const [failed, setFailed] = useState(false);
	const [opening, setOpening] = useState(false);
	const open = useCallback(async () => {
		if (!original || !ready || pending.current) return;
		const controller = new AbortController();
		pending.current = controller;
		setFailed(false);
		setOpening(true);
		try {
			const { invoke } = await import("@tauri-apps/api/core");
			const data = await new Blob([
				JSON.stringify([original.name, original.sha256]),
				"\n",
				original.blob,
			]).arrayBuffer();
			if (controller.signal.aborted) return;
			last.current = original.sha256;
			const opened = await invoke<boolean>("native_open_verified_preview", data);
			if (!controller.signal.aborted) setFailed(!opened);
		} catch {
			if (!controller.signal.aborted) setFailed(true);
		} finally {
			if (pending.current === controller) {
				pending.current = undefined;
				setOpening(false);
			}
		}
	}, [original, ready]);
	useEffect(() => {
		setOpening(false);
		if (original && ready && last.current !== original.sha256) void open();
		return () => {
			pending.current?.abort();
			pending.current = undefined;
		};
	}, [original, ready, open]);
	return original ? { open, opening, failed } : undefined;
}
