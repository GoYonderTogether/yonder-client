import { InteractionCard } from "@yonder/chat-presentation";
import type { ConnectorIntakeCard as IntakeFacts } from "@yonder/protocol";
import { BrandIcon } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronRight, FolderSearch } from "lucide-react";
import { useTranslation } from "react-i18next";

const PRESENTATION: Record<string, string> = {
	"apple-calendar": "appleCalendar",
	"apple-photos": "applePhotos",
	"apple-notes": "appleNotes",
	"apple-voice-memos": "appleVoiceMemos",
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
	const known = Object.hasOwn(PRESENTATION, intake.connectorId) ? PRESENTATION[intake.connectorId] : undefined;
	const name = known ? t(`connectors.${known}.name`) : intake.name;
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
			glyph={
				known ? <BrandIcon name={intake.connectorId} size={32} /> : <FolderSearch aria-hidden size={ICON_SIZE.md} />
			}
			detail={details}
			{...(!open && { label: title })}
			marker={open ? <ChevronRight aria-hidden size={ICON_SIZE.sm} /> : null}
			onOpen={open}
		/>
	);
}
