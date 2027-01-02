import { ApiError } from "@yonder/api-client";
import { ownedBotFor } from "@yonder/chat-model";
import { useItem } from "@yonder/ui-data";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MeetingPanelProvider, useRecordingInFrame } from "../features/meetings/meeting-recording-host.tsx";
import { eligibleMeetingTarget, openMeetingSource } from "../features/meetings/meeting-recording-surface.tsx";
import { useRecordingBot } from "../features/meetings/recording-bot.ts";
import { useLocalFilesAdapter, useLocalFilesContext } from "../lib/local-files.ts";
import { isLocalTaskId } from "../lib/local-task-route.ts";
import { focusInChat } from "../pages/item-focus.ts";
import { SelectionDock } from "../pages/message-selection.tsx";
import { ConversationPage } from "../pages/messages-page.tsx";
import { UpdateGuardContext, UpdateTopNotice } from "../updates/top-notice.tsx";
import { AskMainBotProvider } from "./ask-main-bot.tsx";
import { ComposerQuoteContext } from "./composer-quote.tsx";
import { AI_PATH, conversationPath } from "./conversation-path.ts";
import { chatDockFor } from "./frame-chrome.tsx";
import { FrameComposer, FrameReadingSource } from "./frame-composer.tsx";
import type { FrameNavigationState } from "./frame-navigation-provider.tsx";
import { RecordDockButton, RecordDockProvider, useRecordDock } from "./record-dock.tsx";
import { BotPresetOverlay } from "./task-bot-drawer.tsx";
import { recordDetailTarget } from "./use-frame-back.ts";
import { useFrameChat } from "./use-frame-chat.ts";
import { useFrameMeeting } from "./use-frame-meeting.ts";
import { useMeetingLink } from "./use-meeting-link.ts";
import { useRecordingSpace } from "./use-recording-space.ts";
import { useTaskPreset } from "./use-task-preset.ts";
import { useTrayRecordingActions } from "./use-tray-recording-actions.ts";

export function useFrameMeetingDock(nav: FrameNavigationState) {
	const localFiles = useLocalFilesAdapter();
	const localContext = useLocalFilesContext();
	const waitForSpace = useRecordingSpace(nav.person?.id ?? null);
	const meeting = useFrameMeeting(nav.person?.id ?? null, waitForSpace);
	const [selecting, setSelecting] = useState(false);
	const [slot, setSlot] = useState<HTMLDivElement | null>(null);
	const [composerAttachmentOpen, setComposerAttachmentOpen] = useState(false);

	// Resolve legacy links without opening (and potentially creating) a task conversation.
	const legacy = nav.taskSelection !== "new" && !isLocalTaskId(nav.taskSelection) ? nav.taskSelection : null;
	const focusId = nav.chatTab && !nav.visitsRoute ? new URLSearchParams(nav.location.search).get("focus") : null;
	const record = useMemo(() => recordDetailTarget(nav.settingsState), [nav.settingsState]);
	const overview = !legacy && Boolean(focusId && new URLSearchParams(nav.location.search).get("overview") === focusId);
	const detail = useItem(legacy || focusId, overview);
	const item =
		detail.isError || detail.isPlaceholderData || detail.data?.id !== (legacy || focusId) ? undefined : detail.data;
	const linked = item && focusInChat(item);
	const responsible = item && ownedBotFor(item.botMemberId, nav.person?.id, nav.bot, nav.contacts);
	const owner =
		responsible &&
		(record ? nav.groups.own : nav.items)?.find(
			(c) =>
				c.kind === "direct" &&
				!c.visit &&
				!c.closedReason &&
				(!record ||
					(c.members.length === 2 &&
						c.members.some((member) => member.kind === "person" && member.memberId === nav.person?.id))) &&
				c.members.some((member) => member.kind === "bot" && member.memberId === responsible.id),
		);
	const missingOwner = Boolean(item && nav.items && nav.bot && nav.contacts && (!responsible || (linked && !owner)));
	const wrongOwner = Boolean(
		item &&
			nav.conversation &&
			!nav.conversation.members.some((member) => member.kind === "bot" && member.memberId === item.botMemberId),
	);
	// Only the original's explicit "View task" action may open a separate discussion.
	const openDiscussion = record?.alreadyOpen && nav.settingsState?.explicitRecordTask === true;
	const unavailable =
		(missingOwner && !nav.groups.ownerLookupFailed) ||
		item?.archived ||
		(detail.isSuccess && !detail.isPlaceholderData && !item) ||
		(detail.error instanceof ApiError && [400, 403, 404, 410].includes(detail.error.status));
	const fallback =
		record &&
		(legacy || focusId) &&
		(unavailable ||
			detail.isError ||
			detail.isPaused ||
			nav.groups.ownerLookupFailed ||
			(item && !linked && !openDiscussion) ||
			(focusId && owner && nav.conversation?.id !== owner.id))
			? record
			: undefined;
	const redirect =
		linked && owner && (legacy || (focusId && wrongOwner))
			? `${conversationPath(owner, nav.groupsContext)}?activity=items&focus=${encodeURIComponent(item.id)}${overview ? `&overview=${encodeURIComponent(item.id)}` : ""}`
			: item && focusId && (!linked || missingOwner)
				? `/tasks/${encodeURIComponent(item.id)}`
				: null;
	// A history pop cannot carry new state. Mark only that original if the explicit link was gone.
	const blockedOrigin = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (nav.meOpen) return;
		if (blockedOrigin.current === nav.location.key) {
			blockedOrigin.current = undefined;
			nav.navigate(nav.location, { replace: true, state: { ...nav.location.state, recordTaskUnavailable: true } });
			return;
		}
		if (fallback) {
			if (fallback.alreadyOpen) {
				if (unavailable) blockedOrigin.current = fallback.state.recordOriginKey;
				nav.navigate(-1);
				return;
			}
			nav.navigate(fallback.to, {
				replace: true,
				state: unavailable ? { ...fallback.state, recordTaskUnavailable: true } : fallback.state,
			});
			return;
		}
		if (!redirect) return;
		const state = nav.location.state;
		nav.navigate(redirect, {
			replace: true,
			state: focusId && state?.focusOrigin ? { ...state, fromBotActivity: true } : state,
		});
	}, [fallback, unavailable, redirect, focusId, nav.meOpen, nav.navigate, nav.location]);

	const chat = useFrameChat({
		taskDetail: legacy && !fallback && (!record || openDiscussion) && !linked && responsible ? item : undefined,
		taskReadOnly: Boolean(legacy && missingOwner),
		focus: focusId
			? {
					id: focusId,
					item: fallback || wrongOwner || redirect || !responsible ? undefined : item,
					failed: detail.isError || wrongOwner,
					retry: () => void detail.refetch(),
				}
			: undefined,
		localContext,
		meeting,
		personId: nav.person?.id,
		conversation: nav.conversation,
		task: nav.taskSelection,
		onTopicSent: (id) => {
			if (nav.navigation.current() === "/ai") nav.navigation.open(`/tasks/${encodeURIComponent(id)}`);
		},
		onCreated: (id) => {
			if (nav.navigation.current() === "/tasks/new")
				nav.navigate(`/tasks/${encodeURIComponent(id)}`, { replace: true });
		},
	});
	const { draft, sheetEditor } = chat;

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
	const canQuote = !!pageConversation && !microphoneOccupied && !nav.meOpen && !preset.drawerOpen;
	const composer = selecting ? (
		<div ref={setSlot} />
	) : chat.localTask || nav.composerKind === null || (legacy && !chat.target) ? null : (
		<FrameComposer
			readingSource={
				canQuote ? <FrameReadingSource placement="timeline" chat={chat} onFocusDraft={() => showHistory(true)} /> : null
			}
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
	const recordDock = useRecordDock(nav.tab === "memory");
	const recordAction = nav.tab === "memory" && !nav.meOpen ? recordDock.action : undefined;
	const dock =
		nav.tab === "memory" ? (
			recordAction ? (
				<RecordDockButton open={recordAction} />
			) : null
		) : nav.composerKind === null ? null : (
			chatDockFor(composer, nav.composerKind === "item", nav.conversation)
		);
	const chatVisible = !nav.meOpen && dock === composer && Boolean(chat.target || nav.taskSelection === "new");

	return {
		updateGuard: {
			context: localContext,
			draft: draft.reloadSnapshot,
			draftText: draft.text,
			canDiscardDraft: draft.canDiscardDraft,
			recordingInfo: meeting.active
				? { id: meeting.active.id, title: meeting.active.title, paused: Boolean(meeting.recorder.state.paused) }
				: undefined,
			recording: Boolean(meeting.recorder.state.activeId || meeting.shortVoiceActive),
			shortVoice: meeting.shortVoiceActive,
			busy: () => !meeting.recorder.ready || meeting.recorder.busy || draft.sending || nav.isDirty(),
			persist: draft.preserveBeforeReload,
		},
		localFiles,
		canQuote,
		localContext,
		meeting,
		chat,
		draft,
		preset: {
			...preset,
			addGoal() {
				preset.addGoal();
				if (nav.phone || !pageConversation) return;
				showHistory(true);
				const editor = chat.editorRef.current;
				if (editor) editor.setSelectionRange(editor.value.length, editor.value.length);
			},
		},
		pageConversation,
		historyVisible,
		history,
		recordingSurface,
		startRecording:
			primaryRecordingTarget && meeting.recorder.state.supported
				? () => recordingSurface.start(primaryRecordingTarget)
				: undefined,
		microphoneOccupied,
		composer,
		dock,
		chatVisible,
		recordDock,
		hideMobileTabs: selecting || composerAttachmentOpen || Boolean(focusId || legacy),
		selectionDock: { setSelecting, slot },
		showHistory,
	};
}

export type FrameMeetingDockState = ReturnType<typeof useFrameMeetingDock>;

export function FrameMeetingDockProviders({ dock, children }: { dock: FrameMeetingDockState; children: ReactNode }) {
	return (
		<SelectionDock value={dock.selectionDock}>
			<ComposerQuoteContext value={dock.chat.quote}>
				<AskMainBotProvider value={dock.preset.ask}>
					<MeetingPanelProvider
						value={dock.recordingSurface.panel}
						start={dock.startRecording}
						pending={dock.meeting.live.pendingRecordings}
						listeningConversationId={dock.recordingSurface.listeningConversationId}
					>
						<RecordDockProvider register={dock.recordDock.register}>
							<UpdateGuardContext value={dock.updateGuard}>{children}</UpdateGuardContext>
						</RecordDockProvider>
					</MeetingPanelProvider>
				</AskMainBotProvider>
			</ComposerQuoteContext>
		</SelectionDock>
	);
}

export function FrameMeetingDockOverlays({ nav, dock }: { nav: FrameNavigationState; dock: FrameMeetingDockState }) {
	return (
		<>
			{dock.composer && dock.canQuote ? (
				<FrameReadingSource placement="document" chat={dock.chat} onFocusDraft={() => dock.showHistory(true)} />
			) : null}
			<BotPresetOverlay
				preset={dock.preset}
				title={dock.chat.recipientName ?? nav.bot?.displayName ?? ""}
				history={dock.history}
				status={dock.preset.drawerOpen ? dock.recordingSurface.status : null}
			>
				{dock.composer}
			</BotPresetOverlay>
			<UpdateTopNotice {...dock.updateGuard} />
			{dock.recordingSurface.endConfirm}
		</>
	);
}
