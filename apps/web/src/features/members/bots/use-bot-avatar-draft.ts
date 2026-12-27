import type { Member } from "@yonder/protocol";
import { useUpdateBot, useUploadBotAvatar } from "@yonder/ui-data";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { botAvatarLook, classicAvatarFile } from "../../shared/bot-avatar-art.ts";
import type { BotAvatarSheetValue } from "./bot-avatar-sheet.tsx";
import { describeBotError } from "./bot-error.ts";

// Each layer owns its preview URL. Closing the sheet cannot revoke the form's preview.
export function useAvatarChoice(initial: BotAvatarSheetValue) {
	const [choice, setChoice] = useState<string | { file: File; url: string }>();
	const photo = typeof choice === "object" ? choice : undefined;
	useEffect(
		() => () => {
			if (photo) URL.revokeObjectURL(photo.url);
		},
		[photo],
	);
	return {
		choice,
		value:
			choice === undefined
				? initial
				: { color: typeof choice === "string" ? choice : "", avatarUrl: photo?.url ?? null },
		onSelectColor: (color: string) => setChoice(color),
		onSelectFile: (file: File) => setChoice({ file, url: URL.createObjectURL(file) }),
		reset: () => setChoice(undefined),
	};
}

type ProfileFields = { displayName?: string; botRoleLabel?: string | null };

export function useBotAvatarDraft(bot?: Member) {
	const { t } = useTranslation();
	const update = useUpdateBot();
	const upload = useUploadBotAvatar();
	const storedColor = bot?.avatarColor ?? "";
	const classic = botAvatarLook(bot?.avatarUrl);
	const { choice, ...draft } = useAvatarChoice({
		color: bot?.avatarUrl ? "" : storedColor,
		avatarUrl: classic ? null : (bot?.avatarUrl ?? null),
	});
	const color = typeof choice === "string" && choice ? choice : storedColor;
	// Clearing a photo exposes its old tint. Override that tint with the classic artwork.
	const restoreClassic = choice === "" && !!storedColor && !classic;
	const clear = typeof choice === "string" && !!bot?.avatarUrl && (!!choice || (!classic && !storedColor));
	const changed = clear || restoreClassic || color !== storedColor || typeof choice === "object";

	async function save(fields: ProfileFields = {}, target = bot) {
		if (!target) return;
		const { id } = target;

		try {
			// Creation already includes the name, note and tint. Only the file needs a second call.
			if (bot) {
				if (clear) await update.mutateAsync({ id, clearAvatar: true });
				if (color !== storedColor || Object.keys(fields).length)
					await update.mutateAsync({ id, ...fields, ...(color !== storedColor ? { avatarColor: color } : {}) });
			}
		} catch (failure) {
			throw new Error(describeBotError(failure, t, "bots.saveFailed"), { cause: failure });
		}
		try {
			const file = restoreClassic ? await classicAvatarFile() : typeof choice === "object" ? choice.file : null;
			if (file) await upload.mutateAsync({ id, file });
		} catch (failure) {
			const reason = describeBotError(failure, t, "bots.avatarRetry");
			throw new Error(t(fields.displayName ? "bots.nameSavedUploadFailed" : "bots.uploadFailed", { reason }), {
				cause: failure,
			});
		}
	}

	return { ...draft, changed, save };
}
