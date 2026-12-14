import { IconButton } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

export function TaskActions({
	scheduled,
	onAddItem,
	onAddGoal,
}: {
	scheduled: boolean;
	onAddItem: () => void;
	onAddGoal: () => void;
}) {
	const { t } = useTranslation();
	return (
		<IconButton size="sm" aria-label={t("tasks.create")} onClick={scheduled ? onAddGoal : onAddItem}>
			<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
		</IconButton>
	);
}
