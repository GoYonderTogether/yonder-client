import type { Conversation } from "@yonder/protocol";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice } from "../features/shared/notice.tsx";
import type { ReferenceDraft } from "./ask-main-bot.tsx";
import { draftKey, mayFillDraft, type PresetOutcome, registerPresetTarget, requestPreset } from "./draft-preset.ts";
import type { useChatDraft } from "./use-chat-draft.ts";
import { MAIN_BOT_PATH } from "./use-phone-tabs.ts";

/**
 * Prefill the AI draft from another screen (2026-11-24: creation and editing are always telling the
 * Bot, never a form). A page with an AI composer takes it there: a phone previews it in the tall
 * sheet, a computer fills the composer. A page without one opens the main conversation.
 */
export function useTaskPreset({
	person,
	primary,
	conversation,
	draft,
	open,
	mobile = false,
	path = "",
	composerHere = false,
	drawerTarget = MAIN_BOT_PATH,
	onAi = false,
}: {
	person: { id: string } | null | undefined;
	primary: Conversation | undefined;
	conversation: Conversation | undefined;
	draft: Pick<
		ReturnType<typeof useChatDraft>,
		"loaded" | "quote" | "readingQuote" | "setReadingQuote" | "text" | "files" | "setText" | "revision" | "sending"
	>;
	open: (path: string) => void;
	mobile?: boolean;
	path?: string;
	/** This page's dock shows the AI composer for `conversation`. */
	composerHere?: boolean;
	drawerTarget?: string;
	/** The AI page itself, where the composer needs no sheet. */
	onAi?: boolean;
}) {
	const { t } = useTranslation();
	const mainPath = MAIN_BOT_PATH;
	const notify = useAppNotice();
	const [reference, setReference] = useState<{
		owner: string;
		chat: string;
		fromPath: string;
		source: ReferenceDraft;
	} | null>(null);
	useEffect(() => {
		if (!reference) return;
		if (path !== mainPath) {
			if (path !== reference.fromPath) setReference(null);
			return;
		}
		if (!draft.loaded) return;
		setReference(null);
		if (
			reference.owner !== person?.id ||
			primary?.id !== reference.chat ||
			conversation?.id !== reference.chat ||
			!conversation.isPrimary ||
			conversation.kind !== "direct" ||
			conversation.visit ||
			conversation.closedReason
		)
			return;
		const { text, title, href } = reference.source;
		if (reference.source.preserveQuote && (draft.quote || draft.readingQuote)) {
			notify({ key: "main-quote-in-use", text: t("chat.quoteInUse"), tone: "warning" });
			return;
		}
		draft.setReadingQuote({ label: title, text, ...(href ? { href } : {}) });
	}, [reference, path, person, primary, conversation, draft, notify, t]);
	const [pendingMainPreset, setPendingMainPreset] = useState<string | null>(null);
	const [drawerPath, setDrawerPath] = useState<string | null>(null);
	const pendingDrawerPreset = useRef<string | null>(null);
	const drawerSeed = useRef<{ revision: number; previous: string; conversationId: string } | null>(null);
	const drawerOpen = mobile && drawerPath === path;

	const conversationId = conversation?.id;
	const applyPreset = useEffectEvent((phrase: string): PresetOutcome => {
		if (!draft.loaded) return "not-ready";
		if (!mayFillDraft(draft.text, draft.files.length)) return "refused";
		draft.setText(phrase);
		return "applied";
	});
	useEffect(() => {
		if (!person || !conversation) return;
		const key = draftKey(person.id, conversation.id);
		return registerPresetTarget(key, (phrase) => applyPreset(phrase));
	}, [person, conversation]);
	const applyDrawerPreset = useEffectEvent((id: string) => {
		if (!pendingDrawerPreset.current) return;
		const phrase = pendingDrawerPreset.current;
		pendingDrawerPreset.current = null;
		if (!mayFillDraft(draft.text, draft.files.length)) return;
		drawerSeed.current = { revision: draft.revision + 1, previous: draft.text, conversationId: id };
		draft.setText(phrase);
	});
	useEffect(() => {
		if (drawerOpen && draft.loaded && conversationId) applyDrawerPreset(conversationId);
	}, [drawerOpen, draft.loaded, conversationId]);

	function closeDrawer(preserveDraft = false) {
		setDrawerPath(null);
		pendingDrawerPreset.current = null;
		const seed = drawerSeed.current;
		drawerSeed.current = null;
		if (
			!preserveDraft &&
			seed &&
			seed.conversationId === conversationId &&
			seed.revision === draft.revision &&
			!draft.sending
		)
			draft.setText(seed.previous);
	}
	const closeAfterNavigation = useEffectEvent(() => closeDrawer());
	useEffect(() => {
		if (drawerPath !== null && !drawerOpen) closeAfterNavigation();
	}, [drawerPath, drawerOpen]);

	useEffect(() => {
		if (!pendingMainPreset || path !== mainPath || !person || !primary) return;
		requestPreset(person.id, primary.id, pendingMainPreset);
		setPendingMainPreset(null);
	}, [pendingMainPreset, path, person, primary]);

	function openMain(phrase?: string | null) {
		if (phrase) {
			if (person && primary) requestPreset(person.id, primary.id, phrase);
			else setPendingMainPreset(phrase);
		}
		open(mainPath);
	}

	function expandDrawer() {
		const phrase = pendingDrawerPreset.current;
		closeDrawer(true);
		if (phrase && person && conversationId) requestPreset(person.id, conversationId, phrase);
		open(drawerTarget);
	}

	function openPreset(phrase: string) {
		if (!composerHere || !conversation) return openMain(phrase);
		if (mobile && !onAi) {
			pendingDrawerPreset.current = phrase;
			setDrawerPath(path);
		} else if (person) requestPreset(person.id, conversation.id, phrase);
	}

	/** The tall sheet over a phone page, opened by its AI composer. */
	function openSheet() {
		if (mobile && !onAi) setDrawerPath(path);
	}

	return {
		/** What 「+」 and 「编辑」 use: one sentence in the main Bot's draft, never sent. */
		ask: (phrase: string | ReferenceDraft, navigateToMain = false) => {
			if (typeof phrase === "string") return navigateToMain ? openMain(phrase) : openPreset(phrase);
			if (!person || !primary) return;
			setReference({ owner: person.id, chat: primary.id, fromPath: path, source: phrase });
			openMain();
		},
		addGoal: () => openPreset(t("tasks.presetGoal")),
		drawerOpen,
		openSheet,
		closeDrawer: () => closeDrawer(),
		expandDrawer,
	};
}
