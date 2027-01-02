import { IMAGE_PREPARE_MAX_BYTES } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { pickChatFiles, supportsChatFilePicker } from "../lib/chat-file-picker.ts";
import { CHAT_ATTACHMENT_LIMIT } from "./draft-file.ts";
import { useComposerNotice } from "./use-composer-notice.ts";

/**
 * The legacy `ComposerFileInputs` pickers. A picker hands back its files after `click()` returns, and
 * the person may have switched composer scope (another chat, the 「我」 overlay) while the OS sheet was
 * open. The picker therefore remembers which scope asked, and a mobile direct-send target takes the
 * files only when that scope is still the current one.
 */
export function useFilePicker({
	scope,
	mobile,
	pickedFiles,
	onFiles,
	interrupt,
}: {
	scope: string;
	mobile: boolean;
	pickedFiles: { send: (files: File[], original: boolean) => void } | undefined;
	onFiles: (files: File[]) => void;
	interrupt: () => void;
}) {
	const notice = useComposerNotice(scope, "native-picker");
	const askedBy = useRef<string | undefined>(undefined);
	const current = useRef<string | undefined>(scope);
	useEffect(() => {
		current.current = scope;
		return () => {
			current.current = undefined;
		};
	}, [scope]);
	function open(input: HTMLInputElement | null) {
		askedBy.current = scope;
		if (!mobile && supportsChatFilePicker()) {
			void pickChatFiles(CHAT_ATTACHMENT_LIMIT, IMAGE_PREPARE_MAX_BYTES).then(
				({ files, tooLarge, tooMany }) => {
					if (current.current !== scope) return;
					if (files.length) receive(files, true);
					if (tooLarge || tooMany) notice(tooLarge ? "chat.fileTooLarge" : "chat.tooManyFiles");
				},
				(error: unknown) => {
					if (current.current !== scope) return;
					if (String(error).includes("not found")) input?.click();
					else notice("chat.attachmentFailed");
				},
			);
		} else input?.click();
	}
	function receive(selected: File[], original: boolean) {
		const requested = askedBy.current;
		askedBy.current = undefined;
		interrupt();
		if (mobile && requested !== undefined && requested !== scope) return;
		if (mobile && pickedFiles && requested !== undefined) {
			pickedFiles.send(selected, original);
			return;
		}
		onFiles(selected);
	}
	return { open, receive };
}
