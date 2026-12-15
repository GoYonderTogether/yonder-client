import { usePerson } from "@yonder/ui-data";
import { DesktopBotMcpResume } from "./desktop-bot-mcp-resume.tsx";
import { NotificationPreviewOffer } from "./notification-preview-offer.tsx";
import { PresenceReporter } from "./presence-reporter.tsx";

/**
 * The frame's own side effects that need the signed-in person but no page: the presence report the
 * server uses to skip pushes, and the resume of local MCP the person left on for this installation.
 * Mounted once by the frame, which is the only place that knows who is signed in.
 */
export function FrameEffects({ conversationId }: { conversationId: string | null }) {
	const person = usePerson();
	return (
		<>
			{person && <NotificationPreviewOffer key={person.id} personId={person.id} />}
			<PresenceReporter conversationId={conversationId} />
			<DesktopBotMcpResume personId={person?.id} />
		</>
	);
}
