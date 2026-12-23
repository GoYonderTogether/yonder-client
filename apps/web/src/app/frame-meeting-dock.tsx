import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MeetingPanelProvider, useRecordingInFrame } from "../features/meetings/meeting-recording-host.tsx";
import { eligibleMeetingTarget, openMeetingSource } from "../features/meetings/meeting-recording-surface.tsx";
import { useRecordingBot } from "../features/meetings/recording-bot.ts";
import { useLocalFilesAdapter, useLocalFilesContext } from "../lib/local-files.ts";
import { ConversationPage } from "../pages/messages-page.tsx";
import { UpdateTopNotice } from "../updates/top-notice.tsx";
import { AskMainBotProvider } from "./ask-main-bot.tsx";
import { ComposerQuoteContext } from "./composer-quote.tsx";
import { AI_PATH, conversationPath } from "./conversation-path.ts";
import { chatDockFor } from "./frame-chrome.tsx";
import { FrameComposer, FrameReadingSource } from "./frame-composer.tsx";
import type { FrameNavigationState } from "./frame-navigation-provider.tsx";
import { BotPresetOverlay } from "./task-bot-drawer.tsx";
import { useFrameChat } from "./use-frame-chat.ts";
import { useFrameMeeting } from "./use-frame-meeting.ts";
import { useMeetingLink } from "./use-meeting-link.ts";
import { useTaskPreset } from "./use-task-preset.ts";
import { useTrayRecordingActions } from "./use-tray-recording-actions.ts";

export function useFrameMeetingDock(nav: FrameNavigationState) {
	const localFiles = useLocalFilesAdapter();
	const localContext = useLocalFilesContext();
	const meeting = useFrameMeeting(nav.person?.id ?? null);
	const [composerAttachmentOpen, setComposerAttachmentOpen] = useState(false);
	const sheetEditor = useRef<HTMLTextAreaElement>(null);

	const chat = useFrameChat({
		localContext,
		meeting,
		personId: nav.person?.id,
		conversation: nav.conversation,
		task: nav.taskSelection,
		onCreated: (id) => {
			if (nav.navigation.current() === "/tasks/new")
				nav.navigate(`/tasks/${encodeURIComponent(id)}`, { replace: true });
		},
	});
	const { draft } = chat;

	const recordingConversation = eligibleMeetingTarget(
		!nav.taskSelection ? nav.conversation : undefined,
		(id) =>
			id === nav.bot?.id ||
			Boolean(nav.contacts?.some((member) => member.id === id && nav.person && member.ownerId === nav.person.id)),
	);
	const primaryRecordingTarget = nav.primary
		? eligibleMeetingTarget(nav.primary, (id) => id === nav.bot?.id)
		: undefined;
	useMeetingLink();

	const aiDockHere = nav.composerKind === "ai" && Boolean(nav.conversation) && !chat.localTask;
	const preset = useTaskPreset({
		person: nav.person,
		primary: nav.primary,
		conversation: nav.composerKind === "ai" ? nav.conversation : undefined,
		draft,
		open: nav.navigation.open,
		mobile: nav.phone && !nav.taskSelection,
		path: nav.location.pathname,
		composerHere: aiDockHere,
		drawerTarget: nav.conversation ? conversationPath(nav.conversation, nav.groupsContext) : AI_PATH,
		onAi: nav.tab === "ai",
	});

	const pageConversation = aiDockHere && !nav.chatTab ? nav.conversation : undefined;
	const historyVisible =
		!nav.meOpen &&
		!!pageConversation &&
		(nav.phone ? preset.drawerOpen : nav.layers.expanded && nav.layers.active === "ai-panel");
	const history = pageConversation ? (
		<ConversationPage
			key={pageConversation.id}
			conversationId={pageConversation.id}
			disconnected={nav.disconnected}
			contacts={nav.contacts}
			mainBotHome={nav.phone}
			readActive={historyVisible}
		/>
	) : null;

	const foregroundConversationId = !nav.meOpen && nav.chatTab && !preset.drawerOpen ? nav.conversation?.id : undefined;
	const recordingBot = useRecordingBot(meeting.active, nav.items, nav.groupsContext);
	const { surface: recordingSurface } = useRecordingInFrame({
		layers: nav.layers,
		ownerId: nav.person?.id ?? null,
		foregroundConversationId,
		target: primaryRecordingTarget?.id,
		session: { ...meeting, recordingBot },
		showSource: (target) => openMeetingSource(foregroundConversationId, target.id, nav.primary?.id, nav.tabs.go),
	});

	useTrayRecordingActions(primaryRecordingTarget, { ...meeting, start: recordingSurface.start });

	function showHistory(focus = false) {
		if (!pageConversation) return;
		const editor = chat.editorRef.current;
		if (historyVisible) {
			if (focus) editor?.focus({ preventScroll: true });
			return;
		}
		const open = () => {
			if (nav.phone) preset.openSheet();
			else nav.layers.open({ kind: "ai" });
		};
		if (!focus) return open();
		// The sheet moves the editor. Keep focus inside this tap for the iOS keyboard.
		flushSync(open);
		const next = nav.phone ? sheetEditor.current : chat.editorRef.current;
		next?.focus({ preventScroll: true });
		if (editor && next && next !== editor && next.value === editor.value)
			next.setSelectionRange(editor.selectionStart, editor.selectionEnd);
	}

	const microphoneOccupied = Boolean(meeting.active || meeting.interrupted || meeting.recorder.busy);
	const composer =
		chat.localTask || nav.composerKind === null ? null : (
			<FrameComposer
				chat={chat}
				group={nav.groupsContext}
				microphoneOccupied={microphoneOccupied}
				onVoiceActivityChange={meeting.setShortVoiceActive}
				onAttachmentPanelChange={nav.mobileBot && !preset.drawerOpen ? setComposerAttachmentOpen : undefined}
				onMeeting={recordingConversation ? () => recordingSurface.start(recordingConversation) : undefined}
				disconnected={nav.disconnected}
				sheetEditor={preset.drawerOpen ? sheetEditor : undefined}
				onShowHistory={pageConversation ? showHistory : undefined}
			/>
		);
	const dock = nav.composerKind === null ? null : chatDockFor(composer, nav.composerKind === "item", nav.conversation);
	const chatVisible = !nav.meOpen && dock === composer && Boolean(chat.target || nav.taskSelection === "new");

	return {
		localFiles,
		localContext,
		meeting,
		chat,
		draft,
		preset,
		pageConversation,
		historyVisible,
		history,
		recordingSurface,
		microphoneOccupied,
		composer,
		dock,
		chatVisible,
		composerAttachmentOpen,
		showHistory,
	};
}

export type FrameMeetingDockState = ReturnType<typeof useFrameMeetingDock>;

export function FrameMeetingDockProviders({ dock, children }: { dock: FrameMeetingDockState; children: ReactNode }) {
	return (
		<ComposerQuoteContext value={dock.chat.quote}>
			<AskMainBotProvider value={dock.preset.ask}>
				<MeetingPanelProvider
					value={dock.recordingSurface.panel}
					pending={dock.meeting.live.pendingRecordings}
					listeningConversationId={dock.recordingSurface.listeningConversationId}
				>
					{children}
				</MeetingPanelProvider>
			</AskMainBotProvider>
		</ComposerQuoteContext>
	);
}

export function FrameMeetingDockOverlays({ nav, dock }: { nav: FrameNavigationState; dock: FrameMeetingDockState }) {
	return (
		<>
			{dock.composer && dock.pageConversation && !dock.microphoneOccupied && !nav.meOpen && !dock.preset.drawerOpen ? (
				<FrameReadingSource chat={dock.chat} onFocusDraft={() => dock.showHistory(true)} />
			) : null}
			<BotPresetOverlay
				preset={dock.preset}
				title={dock.chat.recipientName ?? nav.bot?.displayName ?? ""}
				history={dock.history}
				status={dock.preset.drawerOpen ? dock.recordingSurface.status : null}
			>
				{dock.composer}
			</BotPresetOverlay>
			<UpdateTopNotice
				context={dock.localContext}
				draft={dock.draft.reloadSnapshot}
				recordingInfo={
					dock.meeting.active
						? {
								id: dock.meeting.active.id,
								title: dock.meeting.active.title,
								paused: Boolean(dock.meeting.recorder.state.paused),
							}
						: undefined
				}
				recording={Boolean(dock.meeting.recorder.state.activeId || dock.meeting.shortVoiceActive)}
				shortVoice={dock.meeting.shortVoiceActive}
				busy={() => !dock.meeting.recorder.ready || dock.meeting.recorder.busy || dock.draft.sending || nav.isDirty()}
				persist={dock.draft.preserveBeforeReload}
			/>
			{dock.recordingSurface.endConfirm}
		</>
	);
}
