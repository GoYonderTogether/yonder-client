import { IconButton, Menu } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Monitor, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocalChatGptChoices } from "../lib/local-chatgpt-choices.ts";
import { localFilesSupported } from "../lib/local-files.ts";

export function TaskActions({
	scheduled,
	onAddItem,
	onAddGoal,
	onAddLocal,
}: {
	scheduled: boolean;
	onAddItem: () => void;
	onAddGoal: () => void;
	onAddLocal?: () => void;
}) {
	const { t } = useTranslation();
	if (!scheduled && onAddLocal && localFilesSupported())
		return <DesktopTaskActions onAddItem={onAddItem} onAddLocal={onAddLocal} />;
	return (
		<IconButton size="sm" aria-label={t("tasks.create")} onClick={scheduled ? onAddGoal : onAddItem}>
			<Plus size={ICON_SIZE.md} aria-hidden="true" />
		</IconButton>
	);
}

function DesktopTaskActions({ onAddItem, onAddLocal }: { onAddItem: () => void; onAddLocal: () => void }) {
	const { t } = useTranslation();
	const choices = useLocalChatGptChoices();
	return choices.some((choice) => choice.usable) ? (
		<Menu
			label={t("tasks.create")}
			items={[
				{ id: "cloud", label: t("tasks.newItemHeading") },
				{ id: "local", label: t("tasks.localNew"), icon: <Monitor size={ICON_SIZE.sm} aria-hidden="true" /> },
			]}
			onSelect={(id) => (id === "local" ? onAddLocal : onAddItem)()}
			trigger={(props) => (
				<IconButton size="sm" aria-label={t("tasks.create")} {...props}>
					<Plus size={ICON_SIZE.md} aria-hidden="true" />
				</IconButton>
			)}
		/>
	) : (
		<IconButton size="sm" aria-label={t("tasks.create")} onClick={onAddItem}>
			<Plus size={ICON_SIZE.md} aria-hidden="true" />
		</IconButton>
	);
}
