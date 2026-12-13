import { InteractionCard } from "@yonder/chat-presentation";
import type { ConnectorIntakeCard as IntakeFacts } from "@yonder/protocol";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { AudioLines, CalendarDays, ChevronRight, FolderSearch, Images, NotebookPen } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * The connector presentation is owned by the connector settings page; the intake card shows the
 * same icon for the same connector so the owner recognises where it came from.
 */
const PRESENTATION: Record<string, { icon: typeof FolderSearch; key: string }> = {
	"apple-calendar": { icon: CalendarDays, key: "appleCalendar" },
	"apple-photos": { icon: Images, key: "applePhotos" },
	"apple-notes": { icon: NotebookPen, key: "appleNotes" },
	"apple-voice-memos": { icon: AudioLines, key: "appleVoiceMemos" },
};

/**
 * The first message of a connector's import session (PLAN.md 4.2-G): a visible system card, drawn
 * from the server's facts only. The name comes from the catalog's label in the reader's language
 * when it is known; a connector the client does not know yet still states its id, device and range.
 * Only an intake with a reachable session is a navigation control.
 */
export function ConnectorIntakeMessageCard({
	intake,
	sessionId,
	onOpen,
}: {
	intake: IntakeFacts;
	/** The import session this card heads; the card opens it when both are given. */
	sessionId?: string;
	onOpen?: (id: string) => void;
}) {
	const { t } = useTranslation();
	const known = PRESENTATION[intake.connectorId];
	const Icon = known?.icon ?? FolderSearch;
	const name = known ? t(`connectors.${known.key}.name`) : intake.name;
	const range = [
		intake.window.pastDays ? t("chat.connectorIntake.past", { count: intake.window.pastDays }) : null,
		intake.window.futureDays ? t("chat.connectorIntake.ahead", { count: intake.window.futureDays }) : null,
	]
		.filter(Boolean)
		.join(t("members.events.separator"));
	const details = [intake.deviceName, range].filter(Boolean).join(" · ");
	const title = t("chat.connectorIntake.title", { name });
	const open = onOpen && sessionId ? () => onOpen(sessionId) : undefined;
	return (
		<InteractionCard
			className="interaction-card-preview"
			as="div"
			data-connector-intake-card
			title={title}
			glyph={<Icon aria-hidden size={ICON_SIZE.md} />}
			detail={details}
			{...(!open && { label: title })}
			marker={open ? <ChevronRight aria-hidden size={ICON_SIZE.sm} /> : null}
			onOpen={open}
		/>
	);
}
