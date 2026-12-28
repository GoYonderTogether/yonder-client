import type { ModelEffort } from "@yonder/protocol";
import { type ModelChoice, modelChoices, useProviders } from "@yonder/ui-data";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import { useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";
import { type LocalFilesContext, localFilesSupported } from "../lib/local-files.ts";
import { localTaskHistoryFor } from "../lib/local-task-history.ts";
import { useLocalTaskResult } from "../lib/local-task-result.ts";
import { clearLocalTaskActivity, sendLocalTask } from "../lib/local-task-run.ts";

export function useNewTaskModel(creating: boolean, ownerId: string | undefined, context: LocalFilesContext | null) {
	const { t } = useTranslation();
	const notice = useAppNotice();
	const providers = useProviders({ enabled: creating, liveDevices: creating });
	const history = useMemo(
		() =>
			creating && context && context.ownerId === ownerId && localFilesSupported()
				? localTaskHistoryFor(context.ownerId, context.deviceId)
				: null,
		[creating, context, ownerId],
	);
	const localChoices = useLocalChatGptChoices(creating && !!history);
	const { share } = useLocalTaskResult(context, history);
	const [selection, select] = useState<{
		ownerId: string | undefined;
		choice: ModelChoice;
		effort: ModelEffort | null;
	}>();
	useEffect(() => {
		if (!creating || !ownerId) select(undefined);
	}, [creating, ownerId]);
	const selected = creating && selection?.ownerId === ownerId ? selection : undefined;
	const choices = creating ? [...modelChoices(providers.data, t("models.smart")), ...localChoices] : [];
	const choice = selected && choices.find((model) => model.id === selected.choice.id);
	const effort = selected?.effort ?? null;
	const local = creating && selected?.choice.source === "local";

	function accepts(textOnly: boolean) {
		const reason =
			selected && (!choice?.usable || (effort && !choice.efforts?.includes(effort)))
				? "tasks.localModelChanged"
				: local && !textOnly
					? "tasks.localTextOnly"
					: undefined;
		if (reason) notice({ key: reason, text: t(reason), tone: "warning" });
		return !reason;
	}

	function startLocal(prompt: string) {
		const model = localChoices.find((entry) => entry.id === choice?.id);
		if (!context || context.ownerId !== ownerId || !history || !model?.usable) throw new Error("model_unavailable");
		const id = `local-${crypto.randomUUID()}`;
		let accepted = false;
		// The runner persists the first message synchronously before accepting the draft.
		void sendLocalTask(
			context,
			history,
			id,
			prompt,
			model,
			() => {
				accepted = true;
			},
			{
				id,
				title: "",
				messages: [],
				choiceId: model.id,
				modelName: model.name,
				effort,
			},
		).then((resultId) => {
			if (resultId) void share(resultId, id);
		});
		if (!accepted) {
			clearLocalTaskActivity(context, id);
			throw new Error("task_not_started");
		}
		return id;
	}

	return {
		local,
		startLocal,
		accepts,
		params: choice && !local ? { modelChoice: choice.id, effort } : {},
		picker: creating
			? {
					choices,
					choice: choice ?? selected?.choice,
					effort,
					onChange: (choice: ModelChoice | undefined, effort: ModelEffort | null) =>
						select(choice ? { ownerId, choice, effort } : undefined),
				}
			: undefined,
	};
}
