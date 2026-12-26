import type { Conversation, Member } from "@yonder/protocol";
import { Button, Spinner } from "@yonder/ui-components";
import { ListChecks, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { ConversationMessages } from "./conversation-messages.tsx";
import type { FocusedChat } from "./item-focus.ts";
import { useFocusBackdrop } from "./use-focus-backdrop.ts";
import { useMessageScroll } from "./use-message-scroll.ts";

export function FocusedMessages({
	focus,
	conversation,
	person,
	bot,
	contacts,
	disconnected,
}: {
	focus: FocusedChat;
	conversation: Conversation;
	person: Member | undefined;
	bot: Member | undefined;
	contacts: readonly Member[] | undefined;
	disconnected: boolean;
}) {
	const { t } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const query = new URLSearchParams(location.search);
	const panel = query.get("activity") === "items";
	// The header, dock and wrapping text settle after first paint. Follow the same
	// resize/reading anchors as the full chat, even when only a few pixels overflow.
	const { bottom } = useMessageScroll(focus.id, focus.messages, undefined, person?.id, false, 1);
	const change = (
		progress: boolean,
		messageId?: string,
		quote?: { keyboard: boolean; excerpt: string | undefined },
	) => {
		if (progress) query.set("activity", "items");
		else {
			query.delete("activity");
			query.delete("focus");
		}
		navigate(
			{ pathname: location.pathname, search: query.toString(), hash: location.hash },
			{ replace: !quote, state: messageId ? { statusMessageId: messageId, ...quote } : null },
		);
	};
	const backdrop = useFocusBackdrop(() => change(false));
	return (
		<section
			data-item-focus
			role="dialog"
			aria-label={t("tasks.relatedMessages")}
			className="@container absolute inset-0 z-[1] flex min-h-0 flex-col bg-[color-mix(in_srgb,var(--color-bg-base)_82%,transparent)] backdrop-blur-[24px]"
			style={{
				paddingTop: "var(--frame-header-height, 64px)",
				paddingBottom: "calc(var(--native-dock-height, 0px) + var(--floating-status-height, 0px))",
			}}
		>
			<div
				data-focus-space
				{...backdrop}
				className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-[var(--spacing-4)] py-[var(--spacing-4)] sm:px-[var(--spacing-8)]"
			>
				{focus.failed ? (
					<div className="m-auto">
						<Button variant="link" onClick={focus.retry}>
							{t("app.retry")}
						</Button>
					</div>
				) : !focus.item ? (
					<div className="m-auto">
						<Spinner size="sm" label={t("chat.loadingHistory")} />
					</div>
				) : !focus.messages.length ? (
					<p className="m-auto text-center text-caption text-[var(--color-text-secondary)]">
						{t("tasks.noRelatedMessages")}
					</p>
				) : (
					<div data-focus-space className="mx-auto flex w-full max-w-[840px] shrink-0 flex-col gap-[var(--spacing-4)]">
						<ComposerQuoteContext value={null}>
							<ConversationMessages
								items={focus.messages}
								conversation={conversation}
								person={person}
								bot={bot}
								contacts={contacts}
								hasFullHistory
								disconnected={disconnected}
								retrying
								onRetry={() => {}}
								onResend={undefined}
								onShowInChat={(id) => change(false, id)}
								onJumpToQuote={(id, keyboard, _button, excerpt) => change(false, id, { keyboard, excerpt })}
							/>
						</ComposerQuoteContext>
						<div ref={bottom} className="-mt-[var(--spacing-4)] h-px shrink-0" />
					</div>
				)}
			</div>
			{!panel && (
				<div className="mx-auto mb-[var(--spacing-2)] flex max-w-[90%] shrink-0 items-center rounded-full border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] text-caption text-[var(--color-text-secondary)]">
					<button
						type="button"
						className="flex min-h-[var(--control-sm)] min-w-0 cursor-pointer items-center gap-[var(--spacing-2)] ps-[var(--spacing-3)] hover:text-[var(--color-text-primary)]"
						aria-label={t("tasks.viewProgress")}
						title={t("tasks.viewProgress")}
						onClick={() => change(true)}
					>
						<ListChecks size={16} className="shrink-0" aria-hidden />
						<span className="truncate">{focus.item?.title || t("tasks.viewProgress")}</span>
					</button>
					<button
						type="button"
						className="grid size-[var(--control-sm)] shrink-0 cursor-pointer place-items-center hover:text-[var(--color-text-primary)]"
						aria-label={t("tasks.returnToChat")}
						title={t("tasks.returnToChat")}
						onClick={() => change(false)}
					>
						<X size={16} aria-hidden />
					</button>
				</div>
			)}
		</section>
	);
}
