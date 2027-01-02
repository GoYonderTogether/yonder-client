import { isTauri } from "./keychain.ts";

const sources = new WeakMap<File, string>();
export const pickedSource = (file: File) => sources.get(file);

export function supportsChatFilePicker() {
	return (
		isTauri() &&
		/Macintosh|Windows/i.test(navigator.userAgent) &&
		!/iPad|iPhone|Android/i.test(navigator.userAgent) &&
		!(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
	);
}

export async function pickChatFiles(limit: number, maxBytes: number) {
	const { invoke } = await import("@tauri-apps/api/core");
	const picked = await invoke<{ name: string; mime: string; token: string; size: number }[]>("pick_chat_files");
	const files: File[] = [];
	let tooLarge = false;
	for (const { name, mime, token, size } of picked.slice(0, limit)) {
		if (size > maxBytes) {
			tooLarge = true;
			continue;
		}
		const bytes = await invoke<ArrayBuffer>("read_chat_selection", { token });
		const file = new File([bytes], name, { type: mime });
		sources.set(file, token);
		files.push(file);
	}
	return { files, tooLarge, tooMany: picked.length > limit };
}

export async function checkChatSource(token: string, reveal: boolean) {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<boolean>("check_chat_source", { token, reveal });
}
