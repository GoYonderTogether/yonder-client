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
import { subscriptionChoiceId } from "../lib/subscription-choice.ts";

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
		deviceId: string | undefined;
		choice: ModelChoice;
		effort: ModelEffort | null;
	}>();
	useEffect(() => {
		if (!creating) select(undefined);
	}, [creating]);
	const choices = creating ? modelChoices(providers.data, t("models.smart")) : [];
	for (const local of localChoices) {
		if (!context || !history) break;
		if (local.grantedModelId !== local.modelId) {
			choices.push(local);
			continue;
		}
		// An approved account must wait for its device route, even while the gateway is offline or syncing.
		const id = subscriptionChoiceId(providers.data, context, local);
		const device = choices.find(
			(model) => model.source === "device" && model.id === id && model.modelId === local.modelId,
		);
		if (!device || !local.botEndpointId) continue;
		device.accountId = local.accountId;
		device.botEndpointId = local.botEndpointId;
		if (local.providerName) device.providerName = local.providerName;
		device.efforts = (device.efforts ?? []).filter((level) => local.efforts?.includes(level));
		device.usable &&= local.usable;
	}
	const selected = creating ? selection : undefined;
	const effort = selected?.effort ?? null;
	// Re-resolve the exact selection. A changed grant must never turn a draft into a different kind of item.
	const choice =
		selected &&
		choices.find(
			(model) =>
				selected.ownerId === ownerId &&
				model.id === selected.choice.id &&
				model.source === selected.choice.source &&
				model.providerId === selected.choice.providerId &&
				model.modelId === selected.choice.modelId &&
				model.accountId === selected.choice.accountId &&
				model.botEndpointId === selected.choice.botEndpointId &&
				(!model.accountId || selected.deviceId === context?.deviceId) &&
				(!effort || model.efforts?.includes(effort)),
		);
	const local = creating && selected?.choice.source === "local";

	function accepts(textOnly: boolean) {
		const reason =
			selected && !choice?.usable ? "tasks.localModelChanged" : local && !textOnly ? "tasks.localTextOnly" : undefined;
		if (reason) notice({ key: reason, text: t(reason), tone: "warning" });
		return !reason;
	}

	function startLocal(prompt: string) {
		const model = local && choice?.usable && localChoices.find((entry) => entry.id === choice.id);
		if (!context || context.ownerId !== ownerId || !history || !model) throw new Error("model_unavailable");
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
		params: choice?.usable && !local ? { modelChoice: choice.id, effort } : {},
		picker: creating
			? {
					choices,
					choice: choice ?? (selected && { ...selected.choice, usable: false }),
					localHint: t("models.localTaskHint"),
					effort,
					onChange: (choice: ModelChoice | undefined, effort: ModelEffort | null) =>
						select(choice ? { ownerId, deviceId: context?.deviceId, choice, effort } : undefined),
				}
			: undefined,
	};
}
