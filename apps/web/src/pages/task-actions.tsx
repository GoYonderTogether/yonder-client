import { IconButton, Menu, type MenuTriggerProps } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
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
	if (!scheduled && onAddLocal && localFilesSupported())
		return <DesktopTaskActions onAddItem={onAddItem} local={onAddLocal} />;
	return <CreateButton onClick={scheduled ? onAddGoal : onAddItem} />;
}
function CreateButton(props: MenuTriggerProps | { onClick: () => void }) {
	const { t } = useTranslation();
	return (
		<IconButton size="sm" aria-label={t("tasks.create")} {...props}>
			<Plus size={ICON_SIZE.lg} strokeWidth={ICON_STROKE.normal} aria-hidden="true" />
		</IconButton>
	);
}
function DesktopTaskActions({ onAddItem, local }: { onAddItem: () => void; local: () => void }) {
	const { t } = useTranslation();
	const choices = useLocalChatGptChoices();
	if (!choices.some((choice) => choice.usable)) return <CreateButton onClick={onAddItem} />;
	return (
		<Menu
			label={t("tasks.create")}
			items={[
				{ id: "cloud", label: t("tasks.newItemHeading") },
				{ id: "local", label: t("tasks.localNew"), icon: <Monitor size={ICON_SIZE.sm} aria-hidden="true" /> },
			]}
			onSelect={(id) => (id === "local" ? local : onAddItem)()}
			trigger={(props) => <CreateButton {...props} />}
		/>
	);
}
