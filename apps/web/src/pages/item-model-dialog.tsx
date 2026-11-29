import { ModelChoiceList } from "@yonder/feature-me";
import type { ItemDetail } from "@yonder/protocol";
import { modelChoices, useProviders, useTaskSessionModel, useTaskSessionModelActions } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * One task session's own model, the most specific layer above its Bot and the account. It is the
 * same radio list the settings page uses, from the session's own menu; 「跟随」 clears the session's
 * choice so its Bot and scene decide again.
 */
export function ItemModelDialog({ item, onClose }: { item: ItemDetail; onClose: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const providers = useProviders();
	const current = useTaskSessionModel(item.id);
	const actions = useTaskSessionModelActions(item.id);
	const [notice, setNotice] = useState<string | null>(null);
	const choices = modelChoices(providers.data);
	const value = current.data?.choice ?? "";
	const pick = (next: string) => {
		setNotice(null);
		actions.save.mutate(next === "" ? null : next, {
			onSuccess: () => setNotice("models.saved"),
			onError: () => setNotice("models.saveFailed"),
		});
	};
	return (
		<Overlay open onClose={onClose} title={t("models.taskModel")} mode={mode} size="small" closeLabel={t("app.close")}>
			<div className="p-[var(--spacing-4)]">
				{current.isError ? (
					<p role="alert" className="text-caption text-[var(--color-danger)]">
						{t("app.loadFailed")}
					</p>
				) : (
					<ModelChoiceList
						name={`item-model-${item.id}`}
						followValue=""
						followTitle={t("models.taskModelFollow")}
						choices={choices}
						value={value}
						busy={actions.save.isPending}
						footer={
							notice === null ? undefined : (
								<span
									role={notice === "models.saved" ? "status" : "alert"}
									className={notice === "models.saved" ? undefined : "text-[var(--color-danger)]"}
								>
									{t(notice)}
								</span>
							)
						}
						onSelect={pick}
					/>
				)}
			</div>
		</Overlay>
	);
}
