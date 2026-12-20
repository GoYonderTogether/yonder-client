import { useBot, useContacts, useConversations, useData, usePerson, useSkills } from "@yonder/ui-data";
import { AppShell, useDismiss } from "@yonder/ui-shell";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router";
import { useAppNotice } from "../../app/app-notice.tsx";
import { mentionInDraft } from "../../app/completion/mention-in-draft.ts";
import { ComposerQuoteContext } from "../../app/composer-quote.tsx";
import { FileDropZone } from "../../app/file-drop-zone.tsx";
import { frameTabLabels } from "../../app/frame-chrome.tsx";
import { FrameComposer } from "../../app/frame-composer.tsx";
import { useExternalLinks } from "../../app/use-desktop-link-preview.tsx";
import { useFrameChat } from "../../app/use-frame-chat.ts";
import { isDesktopExperience } from "../../lib/platform.ts";
import { usePreviewHistory } from "../../preview/use-preview-history.ts";
import { ConversationPage } from "../messages-page.tsx";

interface Props {
	conversationId: string;
	close: () => void;
	readOnly: boolean;
}

// Keep the landing page mounted behind the real chat. Its styles must not reach the chat or its portals.
export function AssetChat({ conversationId, close, readOnly }: Props) {
	const layer = useRef<HTMLDivElement>(null);
	const notify = useAppNotice();
	const blocker = useBlocker(({ currentLocation, nextLocation }) => nextLocation.pathname !== currentLocation.pathname);
	useEffect(() => {
		if (blocker.state !== "blocked") return;
		blocker.reset();
		notify({ key: "assets-standalone", text: "这里仅提供主聊和资料查看。" });
	}, [blocker, notify]);
	useExternalLinks();
	usePreviewHistory(close);
	useDismiss(true, close, -1);
	useLayoutEffect(() => {
		const previous = document.activeElement;
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		layer.current?.focus({ preventScroll: true });
		return () => {
			document.body.style.overflow = overflow;
			if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
		};
	}, []);
	return createPortal(
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Yonder Bot 主聊"
			tabIndex={-1}
			ref={layer}
			className="fixed inset-0 z-10 overflow-hidden bg-[var(--color-bg-base)] outline-none"
		>
			{readOnly ? (
				<ChatFrame conversationId={conversationId} close={close} />
			) : (
				<LiveChat conversationId={conversationId} close={close} />
			)}
		</div>,
		document.body,
	);
}

// A read-only snapshot never mounts the draft, outbox or speech hooks.
function LiveChat({ conversationId, close }: Omit<Props, "readOnly">) {
	const person = usePerson();
	const conversation = useConversations().data?.items.find((item) => item.id === conversationId);
	const chat = useFrameChat({ personId: person?.id, conversation, localContext: null, task: null, onCreated: close });
	return <ChatFrame conversationId={conversationId} close={close} chat={chat} />;
}

function ChatFrame({
	conversationId,
	close,
	chat,
}: Omit<Props, "readOnly"> & { chat?: ReturnType<typeof useFrameChat> }) {
	const { t } = useTranslation();
	const { realtime, api } = useData();
	const disconnected = useSyncExternalStore(realtime.subscribe, () => realtime.status) === "reconnecting";
	const desktop = isDesktopExperience();
	const bot = useBot();
	const person = usePerson();
	const skills = useSkills();
	const contacts = useContacts();
	const draft = chat?.draft;
	const messages = (
		<ConversationPage
			conversationId={conversationId}
			mainBotHome
			standalone={chat ? "chat" : "preview"}
			contacts={contacts.data?.items}
			disconnected={disconnected}
			onMention={draft?.loaded ? (id, name) => mentionInDraft(draft, id, name) : undefined}
		/>
	);
	return (
		<ComposerQuoteContext value={chat?.quote ?? null}>
			<AppShell
				hideRail
				desktop={desktop}
				tab={{ current: "ai", onSelect: close, labels: frameTabLabels(t), ariaLabel: t("nav.tabs") }}
				meLabel={t("nav.me")}
				settingsLabel={t("nav.settings")}
				meOpen={false}
				onOpenMe={close}
				showContentBack
				onBack={close}
				backLabel={t("app.back")}
				detailOpen
				locationKey="/my-assets"
				titlebarInset={false}
				brand={null}
				list={null}
				labels={{ showList: t("nav.showList"), hideList: t("nav.hideList"), resizeList: t("nav.resizeList") }}
				content={
					draft ? (
						<FileDropZone onFiles={draft.addFiles} disabled={!draft.loaded || draft.sending}>
							{messages}
						</FileDropZone>
					) : (
						messages
					)
				}
				composer={
					chat ? (
						<FrameComposer
							chat={chat}
							microphoneOccupied={false}
							onVoiceActivityChange={() => {}}
							mobilePicker={!desktop}
							onAttachmentPanelChange={undefined}
							onMeeting={undefined}
							disconnected={disconnected}
							skills={skills.data?.items}
							contacts={contacts.data?.items}
							bot={bot}
							personId={person?.id}
							taskSelection={null}
							api={api}
						/>
					) : null
				}
			/>
		</ComposerQuoteContext>
	);
}
