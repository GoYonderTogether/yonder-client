import { IconButton, Menu } from "@yonder/ui-components";
import { ICON_SIZE, ICON_STROKE } from "@yonder/ui-tokens";
import { Bot, ContactRound, Inbox, Plus, ScanLine, UserPlus, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RecordingNoteIcon } from "../../app/recording-note-icon.tsx";

export type ChatAction = "createBot" | "addContact" | "createGroup" | "scan" | "recordMeeting" | "contacts" | "visits";
const ICONS = {
	contacts: ContactRound,
	visits: Inbox,
	createBot: Bot,
	addContact: UserPlus,
	createGroup: Users,
	scan: ScanLine,
	recordMeeting: RecordingNoteIcon,
};

export function ChatMenu({
	mobile,
	onSelect,
	meetings = false,
	contactOnly = false,
	visits = false,
}: {
	mobile: boolean;
	onSelect: (action: ChatAction) => void;
	meetings?: boolean;
	contactOnly?: boolean;
	visits?: boolean;
}) {
	const { t } = useTranslation();
	const actions: ChatAction[] = contactOnly
		? ["addContact", "createGroup"]
		: mobile
			? ["scan", "createBot", "addContact", "createGroup", "contacts"]
			: ["createBot", "addContact", "createGroup"];
	if (meetings) actions.push("recordMeeting");
	if (visits) actions.push("visits");
	const label = t("chatActions.menu");
	return (
		<Menu
			label={label}
			items={actions.map((id) => {
				const Icon = ICONS[id];
				return {
					id,
					label: id === "visits" ? t("visits.incoming") : t(`chatActions.${id}`),
					icon: <Icon size={ICON_SIZE.sm} strokeWidth={ICON_STROKE.normal} aria-hidden />,
				};
			})}
			onSelect={(id) => onSelect(id as ChatAction)}
			trigger={(props) => (
				<IconButton {...props} size="sm" aria-label={label}>
					<Plus size={ICON_SIZE.md} strokeWidth={ICON_STROKE.normal} aria-hidden />
				</IconButton>
			)}
		/>
	);
}
